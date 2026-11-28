import prisma from "@/lib/prisma";
import { hasPermissionWithContext, tenantOf, type AuthContext } from "@/lib/auth/access-control";
import { getManagePermissionForAdapter } from "@/lib/auth/adapter-permissions";
import { PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { PermissionError } from "@/lib/logging/errors";
import { decryptConfig } from "@/lib/crypto";
import { sameAddress } from "@/lib/adapters/stored-secrets";

type Caller = Pick<AuthContext, "tenantId" | "isPlatformAdmin" | "allTenants" | "permissions">;

/** The form a saved login is applied to: its kind, its config and the saved connection it edits, if any. */
export interface LoginForm {
    adapterId: string | undefined;
    config?: unknown;
    configId?: unknown;
}

/**
 * The form-driven endpoints (connection test, database listing, snapshot check, SSH test, folder
 * browse, remote file browser) take a config with a host of the caller's choosing beside the id of
 * a saved login, which they decrypt and hand to that host. So only someone who may change
 * connections of that type, or reveal the saved logins anyway, has one applied, and only a login
 * whose connections they may all change, see `assertMayUseSavedLogins`. And only inside one tenant,
 * since All tenants reads the saved logins of every tenant.
 *
 * @throws PermissionError
 */
export async function assertMayApplySavedLogin(ctx: Caller, form: LoginForm, ids: readonly unknown[]): Promise<void> {
    tenantOf(ctx);
    const { adapterId } = form;
    const manage = adapterId ? getManagePermissionForAdapter(adapterId) : null;
    if (!(manage && hasPermissionWithContext(ctx, manage)) && !hasPermissionWithContext(ctx, PERMISSIONS.CREDENTIALS.REVEAL)) {
        throw new PermissionError(manage ? `${manage} or ${PERMISSIONS.CREDENTIALS.REVEAL}` : PERMISSIONS.CREDENTIALS.REVEAL);
    }
    await assertMayUseSavedLogins(ctx, ids, adapterId ? { configId: form.configId, adapterId, config: form.config ?? null } : undefined);
}

/** Whether a request names a saved login at all, by any of the ids the forms send. */
export function namesSavedLogin(...ids: unknown[]): boolean {
    return ids.some((id) => typeof id === "string" && id.length > 0);
}

/** The saved connection a form tries or an edit changes, whose own logins stay usable at its own address. */
export interface HeldBy {
    configId: unknown;
    /** The kind of the form, a saved connection of another kind holds nothing for it. Left out for an edit of the connection itself. */
    adapterId?: string;
    /** The config of the form or of the edit, left out when the edit keeps the stored one. */
    config?: unknown;
}

/**
 * A saved login only goes to a new address through someone who may change every connection that
 * signs in with it, or who may reveal it anyway. Database sources share the type of their login
 * with FTP, SMB and WebDAV, and SSH logins sit in sources and destinations alike, so the type alone
 * would let someone who only changes destinations send the password of a database to a host of
 * their own, and the other way round. A login no connection uses yet is open to whoever may change
 * the kind it is applied to, like a new one.
 *
 * `heldBy` names the saved connection that a form tries or an edit changes. The logins it holds
 * already pass while its config still dials the address it has stored, see `sameAddress`, since
 * they sign in there anyway. For the form routes and for creating and changing a connection.
 *
 * @throws PermissionError naming the permissions of the other kinds.
 */
export async function assertMayUseSavedLogins(ctx: Pick<AuthContext, "isPlatformAdmin" | "allTenants" | "permissions">, ids: readonly unknown[], heldBy?: HeldBy): Promise<void> {
    if (hasPermissionWithContext(ctx, PERMISSIONS.CREDENTIALS.REVEAL)) return;
    let named = [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
    if (named.length === 0) return;

    const held = await heldLogins(heldBy);
    named = named.filter((id) => !held.includes(id));
    if (named.length === 0) return;

    // The connections of the tenant that runs now, the filter of its scope keeps those of others out.
    const users = await prisma.adapterConfig.findMany({
        where: { OR: [{ primaryCredentialId: { in: named } }, { sshCredentialId: { in: named } }] },
        select: { adapterId: true },
    });
    const needed = new Set<Permission>();
    for (const user of users) {
        // A connection of no known kind is changed by nobody, so only revealing the login reaches it.
        needed.add(getManagePermissionForAdapter(user.adapterId) ?? PERMISSIONS.CREDENTIALS.REVEAL);
    }
    const missing = [...needed].filter((permission) => !hasPermissionWithContext(ctx, permission));
    if (missing.length === 0) return;
    const required = [...missing.filter((permission) => permission !== PERMISSIONS.CREDENTIALS.REVEAL), PERMISSIONS.CREDENTIALS.REVEAL].join(" or ");
    throw new PermissionError(required, {
        message: `Permission denied: this saved login signs in to connections you may not change. Using it elsewhere takes ${required}.`,
    });
}

/** The logins the saved connection holds, while the config keeps its address. */
async function heldLogins(heldBy: HeldBy | undefined): Promise<string[]> {
    const configId = typeof heldBy?.configId === "string" && heldBy.configId ? heldBy.configId : null;
    if (!configId) return [];
    const row = await prisma.adapterConfig.findUnique({
        where: { id: configId },
        select: { adapterId: true, config: true, primaryCredentialId: true, sshCredentialId: true },
    });
    if (!row || (heldBy?.adapterId !== undefined && row.adapterId !== heldBy.adapterId)) return [];
    if (heldBy?.config !== undefined) {
        try {
            // An edit may send its config as JSON text, the way it is stored.
            const config: unknown = typeof heldBy.config === "string" ? JSON.parse(heldBy.config) : heldBy.config;
            if (!config || typeof config !== "object") return [];
            const stored = decryptConfig(JSON.parse(row.config)) as Record<string, unknown>;
            if (!sameAddress(row.adapterId, stored, config as Record<string, unknown>)) return [];
        } catch {
            return [];
        }
    }
    return [row.primaryCredentialId, row.sshCredentialId].filter((id): id is string => !!id);
}
