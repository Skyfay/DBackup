import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { hasPermissionWithContext, tenantOf } from "@/lib/auth/access-control";
import { PERMISSIONS, TRASH_ADMIN_PERMISSION } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { BULK_REQUEST_LIMIT, summarizeBulkResult } from "@/lib/core/bulk";
import { CREDENTIAL_TYPES } from "@/lib/core/credentials";
import { DeleteQuery, PERMANENT_DELETE_REFUSED, isPermanent } from "@/lib/core/delete-mode";
import { configBackupTargetResponse } from "@/lib/server/config-backup-target-guard";
import { auditService } from "@/services/audit-service";
import { changedNames, credentialNames } from "@/services/audit/record-names";
import { credentialChanges, credentialName, credentialSnapshot } from "@/services/auth/credential-audit";
import * as credentialService from "@/services/auth/credential-service";
import { apiRoute, readBody, refuse } from "../api-route";

const FAILURE = "The credential profile request failed. The log of DBackup has the details.";

const CreateSchema = z.object({
    name: z.string().min(1, "Name is required").max(100),
    type: z.enum(CREDENTIAL_TYPES),
    description: z.string().max(500).nullish(),
    data: z.unknown(),
});

const UpdateSchema = z.object({
    name: z.string().min(1).max(100).optional(),
    description: z.string().max(500).nullable().optional(),
    data: z.unknown().optional(),
});

const BulkSchema = z.object({
    action: z.literal("delete"),
    ids: z.array(z.string().min(1)).min(1).max(BULK_REQUEST_LIMIT),
    /** Skips Recently deleted. */
    permanently: z.boolean().optional(),
});

/** Names every field that does not fit, for whoever fills a profile over the API. */
const invalidFields = (error: z.ZodError) => Response.json({ success: false, error: "Invalid request body", message: "Invalid request body", details: z.flattenError(error) }, { status: 400 });

/** The credential profiles, the saved logins of the Vault. */
export function credentialRoutes(app: FastifyInstance): void {
    /** The profiles without their secrets, of one `?type=`, and how often each is used with `?includeCounts=true`. */
    apiRoute(app, {
        method: "GET",
        url: "/api/credentials",
        requires: PERMISSIONS.CREDENTIALS.READ,
        // A type nobody knows is no filter.
        query: z.object({ type: z.enum(CREDENTIAL_TYPES).optional().catch(undefined), includeCounts: z.string().optional() }),
        failure: FAILURE,
        handler: async ({ ctx, query }) => {
            // The pickers ask in a tenant, All tenants would mix the profiles of every tenant.
            tenantOf(ctx);
            const data = query.includeCounts === "true"
                ? await credentialService.listCredentialProfilesWithCounts(query.type)
                : await credentialService.listCredentialProfiles(query.type);
            return Response.json({ success: true, data });
        },
    });

    /** A new profile. */
    apiRoute(app, {
        method: "POST",
        url: "/api/credentials",
        requires: PERMISSIONS.CREDENTIALS.WRITE,
        body: CreateSchema,
        invalid: invalidFields,
        failure: FAILURE,
        handler: async ({ ctx, body: { name, type, description, data } }) => {
            const profile = await credentialService.createCredentialProfile(name, type, data, description ?? undefined);
            await auditService.logFor(ctx, AUDIT_ACTIONS.CREATE, AUDIT_RESOURCES.CREDENTIAL, { name, type }, profile.id);
            return Response.json({ success: true, data: profile }, { status: 201 });
        },
    });

    /** One profile without its secret. */
    apiRoute(app, {
        method: "GET",
        url: "/api/credentials/:id",
        requires: PERMISSIONS.CREDENTIALS.READ,
        failure: FAILURE,
        handler: async ({ params }) => Response.json({ success: true, data: await credentialService.getCredentialProfile(params.id) }),
    });

    /** Changes a profile. What the body leaves out stays as it is. */
    apiRoute(app, {
        method: "PUT",
        url: "/api/credentials/:id",
        readsBody: UpdateSchema,
        requires: PERMISSIONS.CREDENTIALS.WRITE,
        failure: FAILURE,
        handler: async ({ ctx, params: { id }, request }) => {
            // The login of the destination of the configuration backup changes only with a platform admin.
            const locked = await configBackupTargetResponse(ctx, { credentialIds: [id] });
            if (locked) return locked;
            const { body, refused } = await readBody(request, UpdateSchema, invalidFields);
            if (refused) return refused;

            const before = await credentialSnapshot(id);
            const profile = await credentialService.updateCredentialProfile(id, body);
            // Secrets are compared, never written: a changed one is only marked as changed.
            await auditService.logFor(ctx, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.CREDENTIAL, {
                name: profile.name,
                ...(before && before.name !== profile.name ? { renamedFrom: before.name } : {}),
                changes: credentialChanges(before, await credentialSnapshot(id)),
            }, id);
            return Response.json({ success: true, data: profile });
        },
    });

    /** Deletes a profile into Recently deleted, unless `?permanently=true`, which needs the right to change the settings too. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/credentials/:id",
        query: DeleteQuery,
        requires: PERMISSIONS.CREDENTIALS.DELETE,
        failure: FAILURE,
        handler: async ({ ctx, params: { id }, query }) => {
            const locked = await configBackupTargetResponse(ctx, { credentialIds: [id] });
            if (locked) return locked;
            const permanently = isPermanent(query);
            if (permanently && !hasPermissionWithContext(ctx, TRASH_ADMIN_PERMISSION)) return refuse(403, PERMANENT_DELETE_REFUSED);

            // Read first, the profile is gone afterwards.
            const name = await credentialName(id);
            await credentialService.deleteCredentialProfile(id, { permanently, by: ctx.userId });
            await auditService.logFor(ctx, AUDIT_ACTIONS.DELETE, AUDIT_RESOURCES.CREDENTIAL, { name, ...(permanently ? { permanently: true } : {}) }, id);
            return Response.json({ success: true });
        },
    });

    /** The connections that log in with a profile. */
    apiRoute(app, {
        method: "GET",
        url: "/api/credentials/:id/usage",
        requires: PERMISSIONS.CREDENTIALS.READ,
        failure: FAILURE,
        handler: async ({ params }) => {
            const usage = await credentialService.getCredentialUsage(params.id);
            return Response.json({ success: true, data: { count: usage.length, references: usage } });
        },
    });

    /** A profile with its secret. Highly sensitive, so it has a right of its own and every call is audited. */
    apiRoute(app, {
        method: "GET",
        url: "/api/credentials/:id/reveal",
        requires: PERMISSIONS.CREDENTIALS.REVEAL,
        failure: FAILURE,
        handler: async ({ ctx, params: { id } }) => {
            // The login of the destination of the configuration backup shows only to a platform admin.
            const locked = await configBackupTargetResponse(ctx, { credentialIds: [id] });
            if (locked) return locked;
            // The profile without its secret, which names the entry. An unknown id ends here as a 404.
            const profile = await credentialService.getCredentialProfile(id);
            // Audit BEFORE decrypting the secret so a reveal is never silent. An entry that could not
            // be written throws, and the secret stays where it is.
            await auditService.logForStrict(ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.CREDENTIAL, { action: "reveal", name: profile.name }, id);
            const payload = await credentialService.getDecryptedCredentialData(id);
            return Response.json({ success: true, data: { id: profile.id, name: profile.name, type: profile.type, payload } });
        },
    });

    /**
     * Deletes several profiles. One still attached to a connection is refused per entry with its
     * reference count, rather than aborting the selection.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/credentials/bulk",
        requires: PERMISSIONS.CREDENTIALS.DELETE,
        body: BulkSchema,
        invalid: "Invalid request body",
        failure: "The bulk action failed. The log of DBackup has the details.",
        handler: async ({ ctx, body: { ids, permanently = false } }) => {
            if (permanently && !hasPermissionWithContext(ctx, TRASH_ADMIN_PERMISSION)) return refuse(403, PERMANENT_DELETE_REFUSED);
            const locked = await configBackupTargetResponse(ctx, { credentialIds: ids });
            if (locked) return locked;

            // Read first, a deleted profile is gone afterwards.
            const names = await credentialNames(ids);
            const result = await credentialService.deleteCredentialProfiles(ids, { permanently, by: ctx.userId });
            await auditService.logFor(ctx, AUDIT_ACTIONS.DELETE, AUDIT_RESOURCES.CREDENTIAL, {
                bulk: true,
                requested: ids.length,
                succeeded: result.succeeded.length,
                failed: result.failed.length,
                names: changedNames(result.succeeded, names),
                ...(permanently ? { permanently: true } : {}),
            });
            return Response.json({ success: true, data: result, message: summarizeBulkResult(result, { verb: "delete", verbPast: "deleted", noun: "credential profile" }) });
        },
    });
}
