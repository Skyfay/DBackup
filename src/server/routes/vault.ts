import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { checkPermissionWithContext, tenantOf } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { configBackupTargetRefusal } from "@/lib/server/config-backup-target-guard";
import { attachmentDisposition } from "@/lib/server/content-disposition";
import { auditService } from "@/services/audit-service";
import * as encryptionService from "@/services/backup/encryption-service";
import { buildRecoveryKit, type RecoveryKitProfile } from "@/services/backup/recovery-kit";
import { VAULT_AUDIT } from "@/services/vault/vault-audit";
import { getVaultCredentials } from "@/services/vault/vault-credentials";
import { getVaultKeys } from "@/services/vault/vault-keys";
import { apiRoute, refuse } from "../api-route";

/** Named after the profile when there is one, so a folder of kits stays tellable apart, by how many otherwise. */
const kitName = (profiles: RecoveryKitProfile[]) => profiles.length === 1
    ? `recovery_kit_${profiles[0].name.replace(/[^a-z0-9]/gi, "_").toLowerCase()}.zip`
    : `recovery_kit_${profiles.length}_profiles.zip`;

/** The page Vault and the recovery kits. */
export function vaultRoutes(app: FastifyInstance): void {
    /** The Encryption tab: every key with what encrypts with it, what it protects and its recovery kit. Never a key. */
    apiRoute(app, {
        method: "GET",
        url: "/api/vault/keys",
        requires: PERMISSIONS.VAULT.READ,
        failure: "The keys could not be loaded",
        handler: async ({ ctx }) => {
            // The page asks for a tenant first, All tenants would mix the lists of every tenant.
            tenantOf(ctx);
            return Response.json({ success: true, data: await getVaultKeys() });
        },
    });

    /**
     * The Credentials tab: every profile with the connections that log in with it. Never a secret. The
     * tab lies on the Vault page, which opens with vault:read, so it takes vault:read and
     * credentials:read, the same rule as the saved logins of the search in the header. The pickers of
     * the connection forms read the profiles through `/api/credentials` with credentials:read alone.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/vault/credentials",
        requires: PERMISSIONS.VAULT.READ,
        failure: "The credential profiles could not be loaded",
        handler: async ({ ctx }) => {
            checkPermissionWithContext(ctx, PERMISSIONS.CREDENTIALS.READ);
            // The page asks for a tenant first, All tenants would mix the lists of every tenant.
            tenantOf(ctx);
            return Response.json({ success: true, data: await getVaultCredentials() });
        },
    });

    /**
     * Builds a Recovery Kit for one or more encryption profiles.
     *
     * `{ "ids": [...] }` in the body selects which. Several in one kit is the point: a backup records
     * the profile that encrypted it, so a kit holding every key opens every backup without anyone
     * having to work out which of their kits belongs to which job. The ids are not secret, the keys
     * are, and those are only ever in the response body. A POST, since a kit marks its keys and
     * writes an entry, which a GET that a link or a prefetch can send must never do.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/vault/recovery-kit",
        // Exporting master keys is the most sensitive read in the product.
        requires: PERMISSIONS.VAULT.WRITE,
        body: z.object({ ids: z.array(z.string().trim().min(1).max(200)).max(500) }),
        failure: "The recovery kit could not be built. The log of DBackup has the details.",
        handler: async ({ ctx, body }) => {
            const ids = [...new Set(body.ids)];
            if (ids.length === 0) return refuse(400, "No encryption profiles selected");
            // The key of the configuration backup goes into a kit only for a platform admin.
            const locked = await configBackupTargetRefusal(ctx, { profileIds: ids });
            if (locked) return refuse(403, locked);

            // The profiles without their keys first, which name the entry. An unknown id ends here
            // with nothing logged and no key read.
            const found: { id: string; name: string }[] = [];
            for (const id of ids) {
                const profile = await encryptionService.getEncryptionProfile(id);
                if (!profile) return refuse(404, `Encryption profile ${id} not found`);
                found.push({ id: profile.id, name: profile.name });
            }

            // Logged before a key is decrypted, so a kit is never silent. An entry that could not be
            // written throws, and no key leaves.
            await auditService.logForStrict(
                ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.VAULT,
                { action: VAULT_AUDIT.KIT, name: found.map((profile) => profile.name).join(", "), profileIds: ids },
                ids.length === 1 ? ids[0] : undefined,
            );

            const profiles: RecoveryKitProfile[] = [];
            for (const profile of found) profiles.push({ ...profile, masterKeyHex: await encryptionService.getDecryptedMasterKey(profile.id) });
            const zip = await buildRecoveryKit({ profiles });
            // Kept on the keys, so the Vault stops warning about a key that was never in a kit. The
            // audit entry above is cleaned after a while, this is not.
            await encryptionService.markRecoveryKit(ids);

            return new Response(new Uint8Array(zip), {
                headers: { "Content-Type": "application/zip", "Content-Disposition": attachmentDisposition(kitName(profiles)) },
            });
        },
    });
}
