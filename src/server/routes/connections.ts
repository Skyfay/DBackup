import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { toAdapterListItem } from "@/lib/adapters/dto";
import { checkPermissionWithContext, hasPermissionWithContext, type AuthContext } from "@/lib/auth/access-control";
import { getReadPermissionForAdapterType, getWritePermissionForAdapterType, PERMISSIONS, TRASH_ADMIN_PERMISSION } from "@/lib/auth/permissions";
import { assertMayUseSavedLogins } from "@/lib/auth/saved-login-access";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { BULK_REQUEST_LIMIT, summarizeBulkResult } from "@/lib/core/bulk";
import { DeleteQuery, PERMANENT_DELETE_REFUSED, isPermanent } from "@/lib/core/delete-mode";
import { isStorageRole } from "@/lib/core/storage-roles";
import { ConflictError } from "@/lib/logging/errors";
import { configBackupTargetResponse, savedLoginRefusal, storedSecretsRefusal } from "@/lib/server/config-backup-target-guard";
import { CONNECTION_GONE_ROW, connectionNotFound, seesConnectionType } from "@/lib/server/connection-access";
import { SEE_SHARING_PERMISSION } from "@/lib/tenant/sharing";
import { cloneAdapter } from "@/services/adapters/adapter-clone";
import { createAdapter } from "@/services/adapters/adapter-create";
import { getAdapterType, getConnectionLoginIds, listAdapters } from "@/services/adapters/adapter-list";
import { deleteAdapter, deleteAdapters, updateAdapterFlags, type AdapterFlagChange } from "@/services/adapters/adapter-service";
import { updateAdapter } from "@/services/adapters/adapter-update";
import { auditService } from "@/services/audit-service";
import { changedNames, connectionNames } from "@/services/audit/record-names";
import { platformGroupService } from "@/services/user/platform-group-service";
import { apiRoute, readBody, refuse } from "../api-route";

registerAdapters();

const BY_KIND = "the kind of the connection decides the right, checked in the handler";

const Kind = z.enum(["database", "storage", "notification"]);

/** What a connection is made of. A new config goes through the schema of its adapter in the service. */
const SettingsSchema = z.object({
    name: z.string().optional(),
    config: z.union([z.record(z.string(), z.unknown()), z.string()]).optional(),
    metadata: z.record(z.string(), z.unknown()).nullish(),
    primaryCredentialId: z.string().nullish(),
    sshCredentialId: z.string().nullish(),
    storageRole: z.string().nullish(),
    sshHostKey: z.unknown().optional(),
});
const CreateSchema = SettingsSchema.extend({ type: z.string().optional(), adapterId: z.string().optional() });

const CloneSchema = z.object({ name: z.string().optional(), role: z.unknown().optional() }).optional();

/** The settings actions, and what each one switches. */
const FLAG_ACTIONS = {
    "disable-health-alerts": { healthNotificationsDisabled: true },
    "enable-health-alerts": { healthNotificationsDisabled: false },
    "exclude-from-restore": { isRestoreExcluded: true },
    "include-in-restore": { isRestoreExcluded: false },
    "disable-integrity-checks": { skipVerification: true },
    "enable-integrity-checks": { skipVerification: false },
    "mark-air-gapped": { airGapped: true },
    "unmark-air-gapped": { airGapped: false },
} satisfies Record<string, AdapterFlagChange>;
type FlagAction = keyof typeof FLAG_ACTIONS;

const BulkSchema = z.object({
    action: z.enum(["delete", ...(Object.keys(FLAG_ACTIONS) as FlagAction[])]),
    ids: z.array(z.string().min(1)).min(1).max(BULK_REQUEST_LIMIT),
    /** A delete skips Recently deleted. */
    permanently: z.boolean().optional(),
});

/** Checks the right to change a connection. A missing one and one the caller may not read answer alike, and only then the right counts. */
async function refuseChange(ctx: AuthContext, id: string): Promise<Response | null> {
    const type = await getAdapterType(id);
    if (!seesConnectionType(ctx, type)) return connectionNotFound();
    checkPermissionWithContext(ctx, getWritePermissionForAdapterType(type));
    return null;
}

/** The connections: servers, destinations, directory sources and channels. */
export function connectionRoutes(app: FastifyInstance): void {
    /**
     * The connections of one `?type=`, each as the safe DTO, so a decrypted secret never reaches the
     * client whatever the caller may see. Storage splits into two exclusive roles: callers that only
     * care about one pass `role`, the job form omits it and splits the answer itself. The connection
     * tables ask for usage, last backup and health on top with `overview=true`, and the Connections
     * page with `shared=true` for the servers of other tenants whose databases the tenant holds.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters",
        signedIn: BY_KIND,
        query: z.object({ type: Kind, role: z.string().toUpperCase().optional(), overview: z.string().optional(), shared: z.string().optional() }),
        invalid: "Type parameter is required (database, storage, or notification)",
        failure: "The connections could not be loaded. The log of DBackup has the details.",
        handler: async ({ ctx, query: { type, role, overview, shared } }) => {
            checkPermissionWithContext(ctx, getReadPermissionForAdapterType(type));
            // A tenant has to be open, All tenants lists none of the shared servers. The newest backup
            // of each database comes along for whoever may see, restore or download it.
            const sharedServers = type === "database" && shared === "true" && ctx.tenantId && !ctx.allTenants
                ? {
                    tenantId: ctx.tenantId,
                    backups: [PERMISSIONS.STORAGE.READ, PERMISSIONS.STORAGE.RESTORE, PERMISSIONS.STORAGE.DOWNLOAD].some((permission) => hasPermissionWithContext(ctx, permission)),
                }
                : undefined;
            const shares = hasPermissionWithContext(ctx, SEE_SHARING_PERMISSION);
            return Response.json(await listAdapters(type, {
                role: isStorageRole(role) ? role : undefined,
                overview: overview === "true",
                shares,
                // The tenants a share names, within the reach of the platform group of the viewer.
                shareReach: shares ? await platformGroupService.reachOf(ctx.userId) : undefined,
                sharedServers,
            }));
        },
    });

    /** A new connection. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters",
        signedIn: BY_KIND,
        body: CreateSchema,
        failure: "The connection could not be created. The log of DBackup has the details.",
        handler: async ({ ctx, body }) => {
            // A kind without a right of its own is no connection, so nothing is created.
            const type = Kind.safeParse(body.type).data;
            if (!type) return refuse(400, "The type must be database, storage or notification");
            checkPermissionWithContext(ctx, getWritePermissionForAdapterType(type));
            const { name, adapterId, config, primaryCredentialId, sshCredentialId } = body;
            // A new connection never signs in with the logins of the destination of the configuration backup.
            const locked = await savedLoginRefusal(ctx, primaryCredentialId, sshCredentialId);
            if (locked) return locked;
            // Nor with a saved login of connections of another kind the caller may not change.
            await assertMayUseSavedLogins(ctx, [primaryCredentialId, sshCredentialId]);
            if (!name || !adapterId || !config) return refuse(400, "Missing required fields");

            const connection = await createAdapter({ ...body, name, type, adapterId, config });
            await auditService.logFor(ctx, AUDIT_ACTIONS.CREATE, AUDIT_RESOURCES.ADAPTER, { name, type, adapterId }, connection.id);
            return Response.json(toAdapterListItem(connection), { status: 201 });
        },
    });

    /** Changes a connection. What the body leaves out stays as it is. */
    apiRoute(app, {
        method: "PUT",
        url: "/api/adapters/:id",
        readsBody: SettingsSchema,
        signedIn: BY_KIND,
        failure: "The connection could not be saved. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, request }) => {
            // Pointed elsewhere or given another login, the next configuration backup would go there.
            const refusal = await refuseChange(ctx, id) ?? await configBackupTargetResponse(ctx, { connectionIds: [id] });
            if (refusal) return refusal;
            const { body, refused } = await readBody(request, SettingsSchema);
            if (refused) return refused;

            const { config, primaryCredentialId, sshCredentialId } = body;
            // Nor does another connection sign in with the logins of that destination, the ones the
            // request names and, for a new config, the ones it keeps.
            const kept = config !== undefined ? await getConnectionLoginIds(id) : [];
            const locked = await savedLoginRefusal(ctx, primaryCredentialId, sshCredentialId, ...kept);
            if (locked) return locked;
            // Nor with a saved login of connections of another kind the caller may not change, unless
            // the connection holds it already and keeps its address.
            await assertMayUseSavedLogins(ctx, [primaryCredentialId, sshCredentialId, ...kept], { configId: id, config });

            const result = await updateAdapter(id, body);
            if (!result) return connectionNotFound();
            const { adapter, previousName, changes } = result;
            await auditService.logFor(ctx, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.ADAPTER, {
                name: adapter.name,
                ...(previousName !== adapter.name ? { renamedFrom: previousName } : {}),
                changes,
            }, adapter.id);
            return Response.json(toAdapterListItem(adapter));
        },
    });

    /** Deletes a connection into Recently deleted, unless `?permanently=true`, which needs the right to change the settings too. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/adapters/:id",
        query: DeleteQuery,
        signedIn: BY_KIND,
        failure: "The connection could not be deleted.",
        handler: async ({ ctx, params: { id }, query }) => {
            // The destination of the configuration backup goes only with a platform admin.
            const refusal = await refuseChange(ctx, id) ?? await configBackupTargetResponse(ctx, { connectionIds: [id] });
            if (refusal) return refusal;
            const permanently = isPermanent(query);
            if (permanently && !hasPermissionWithContext(ctx, TRASH_ADMIN_PERMISSION)) return refuse(403, PERMANENT_DELETE_REFUSED);

            try {
                const deleted = await deleteAdapter(id, { permanently, by: ctx.userId });
                await auditService.logFor(ctx, AUDIT_ACTIONS.DELETE, AUDIT_RESOURCES.ADAPTER, { name: deleted.name, ...(permanently ? { permanently: true } : {}) }, id);
                return Response.json({ success: true });
            } catch (error: unknown) {
                // Still in use has always been a 400 here.
                if (error instanceof ConflictError) return refuse(400, error.message);
                throw error;
            }
        },
    });

    /** A copy of a connection. Without a `name` it gets a free one, and without a `role` it keeps the one of the original. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/:id/clone",
        readsBody: CloneSchema,
        signedIn: BY_KIND,
        failure: "The connection could not be copied.",
        handler: async ({ ctx, params: { id }, request }) => {
            // A copy of the destination of the configuration backup keeps its logins in a connection
            // its guard does not know, which its owner then points at another host.
            const refusal = await refuseChange(ctx, id) ?? await storedSecretsRefusal(ctx, id);
            if (refusal) return refusal;
            const { body, refused } = await readBody(request, CloneSchema);
            if (refused) return refused;

            const result = await cloneAdapter(id, { name: body?.name, role: body?.role });
            if (!result) return connectionNotFound();
            const { clone, original } = result;
            await auditService.logFor(ctx, AUDIT_ACTIONS.CREATE, AUDIT_RESOURCES.ADAPTER, { name: clone.name, clonedFrom: original.id, clonedFromName: original.name }, clone.id);
            return Response.json(toAdapterListItem(clone), { status: 201 });
        },
    });

    /**
     * Deletes several connections, or switches a setting on several at once.
     *
     * Connections are one table behind three rights, so the check is per distinct type in
     * the selection rather than one blanket check. Deleting a mixed selection therefore
     * requires every right it touches, of the kinds the caller may see, see `seesConnectionType`.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/bulk",
        signedIn: BY_KIND,
        body: BulkSchema,
        invalid: "Invalid request body",
        failure: "The bulk action failed. The log of DBackup has the details.",
        handler: async ({ ctx, body: { action, ids, permanently = false } }) => {
            if (action === "delete" && permanently && !hasPermissionWithContext(ctx, TRASH_ADMIN_PERMISSION)) return refuse(403, PERMANENT_DELETE_REFUSED);
            // Resolving the types is a read of nothing but the type column, and it has to come
            // before the check because the check depends on it. A connection of a kind the caller
            // may not even read counts as missing, so the answer never tells that it exists.
            const typed = await Promise.all(ids.map(async (id) => ({ id, type: await getAdapterType(id) })));
            const seen = typed.filter((row): row is { id: string; type: string } => seesConnectionType(ctx, row.type));
            if (seen.length === 0) return refuse(404, "No matching connections");
            for (const type of new Set(seen.map((row) => row.type))) checkPermissionWithContext(ctx, getWritePermissionForAdapterType(type));

            const targets = seen.map((row) => row.id);
            // A selection with the destination of the configuration backup goes only with a platform admin.
            const locked = await configBackupTargetResponse(ctx, { connectionIds: targets });
            if (locked) return locked;

            const deleting = action === "delete";
            // Read first, a deleted connection is gone afterwards.
            const names = await connectionNames(targets);
            const acted = deleting ? await deleteAdapters(targets, { permanently, by: ctx.userId }) : await updateAdapterFlags(targets, FLAG_ACTIONS[action]);
            // A missing id and one the caller may not see fail with the same row.
            const gone = typed.filter((row) => !targets.includes(row.id)).map((row) => ({ id: row.id, error: CONNECTION_GONE_ROW }));
            const result = { ...acted, failed: [...acted.failed, ...gone] };
            await auditService.logFor(ctx, deleting ? AUDIT_ACTIONS.DELETE : AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.ADAPTER, {
                bulk: true,
                ...(deleting ? (permanently ? { permanently: true } : {}) : { change: action }),
                requested: ids.length,
                succeeded: result.succeeded.length,
                failed: result.failed.length,
                names: changedNames(result.succeeded, names),
            });
            const labels = deleting
                ? { verb: "delete", verbPast: "deleted", noun: "connection" }
                : { verb: "update", verbPast: "updated", noun: "connection" };
            return Response.json({ success: true, data: result, message: summarizeBulkResult(result, labels) });
        },
    });
}
