import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { assertRestoreFolder } from "@/lib/archive/remote-paths";
import { tenantOf, type AuthContext } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { BULK_REQUEST_LIMIT, emptyBulkResult, summarizeBulkResult } from "@/lib/core/bulk";
import type { NotFoundError } from "@/lib/logging/errors";
import { configBackupRefusal, configBackupSelection } from "@/lib/server/config-backup-guard";
import { auditedProbe } from "@/services/adapters/probe-audit";
import { auditService } from "@/services/audit-service";
import { getStorageHistory } from "@/services/dashboard-service";
import { ANY_STORAGE_ROLE, findDestinationPath } from "@/services/sharing/destination-access";
import { analyzeBackup, browseArchive } from "@/services/storage/backup-contents";
import { backupAuditDetails, destinationAuditName } from "@/services/storage/backup-audit";
import { deleteBackupsBulk, setBackupsLocked } from "@/services/storage/bulk-delete";
import { startCopyVerification } from "@/services/storage/copy-verification";
import { checkRestorePath } from "@/services/storage/restore-path-check";
import { isMissingStorage } from "@/services/storage/storage-lookup";
import { storageService } from "@/services/storage/storage-service";
import { verificationService } from "@/services/storage/verification-service";
import { userService } from "@/services/user/user-service";
import { apiRoute, BackupPathSchema, firstIssue, refuse } from "../api-route";

registerAdapters();

/** Listing what a backup holds is part of restoring it and of downloading from it. */
const READS_CONTENTS = [PERMISSIONS.STORAGE.RESTORE, PERMISSIONS.STORAGE.DOWNLOAD];

const STORAGE_GONE = "Storage adapter not found";
const DESTINATION_GONE = "Destination not found";

/** The destination itself, or the metadata of the backup, the only other thing a look into one can miss. */
const missingIn = (error: NotFoundError) => isMissingStorage(error) ? STORAGE_GONE : "Backup metadata not found";

/** The vault profile someone picked after being asked for a key. Every request that opens the backup carries it, since the one that raised the question is rarely the last that needs the answer. */
const ProfileSchema = z.string().optional();
const keyOf = (profileId: string | undefined) => profileId ? { profileId } : undefined;

const BULK_LABELS = {
    delete: { verb: "delete", verbPast: "deleted", noun: "backup" },
    lock: { verb: "lock", verbPast: "locked", noun: "backup" },
    unlock: { verb: "unlock", verbPast: "unlocked", noun: "backup" },
} as const;

/** Refreshes the numbers of a destination after files of it went, without making the answer wait. */
function refreshStats(id: string): void {
    void import("@/services/dashboard-service").then(({ refreshStorageStatsCache }) => refreshStorageStatsCache({ configIds: [id] })).catch(() => {});
}

/**
 * Why a check of a backup against its checksum is refused. Whoever may see the backups checks them,
 * as before tenants: the check hands nothing out, and the one thing it writes is its own result. It
 * changes a backup of one tenant, so All tenants checks none.
 */
async function refuseCheck(ctx: AuthContext, id: string, file: string): Promise<Response | null> {
    // A backup in the tenant's view of the destination, the way the download reads it, before
    // anything is checked or noted.
    await findDestinationPath(id, file, tenantOf(ctx));
    // A configuration backup is read only by a platform admin with a session, its check too,
    // which downloads it and notes the result in its sidecar, like `verify-copies`.
    return configBackupRefusal(ctx, id, file);
}

/** The files of one destination: listed, looked into, checked, locked and deleted. */
export function backupFileRoutes(app: FastifyInstance): void {
    /** The backups of a destination with their metadata, live from the storage with `?refresh=true`. */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/:id/files",
        requires: PERMISSIONS.STORAGE.READ,
        query: z.object({ typeFilter: z.string().optional(), refresh: z.string().optional() }),
        failure: "The files of the destination could not be listed. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, query }) => {
            const live = query.refresh === "true";
            const list = () => storageService.listFilesWithMetadata(id, query.typeFilter, live);
            if (!live) return Response.json(await list());
            // A refresh lists the destination live with its saved login, so it gets an entry like Check now,
            // once it ran. A destination the tenant may not use is a refusal and writes none.
            const name = await destinationAuditName(id);
            return Response.json(await auditedProbe(ctx, "storage_check", { record: { id, name }, ...(name ? { names: [name] } : {}) }, list));
        },
    });

    /** Deletes one backup with its sidecars. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/storage/:id/files",
        requires: PERMISSIONS.STORAGE.DELETE,
        body: z.object({ path: z.string().min(1) }),
        invalid: "Path is required",
        failure: "The file could not be deleted. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: { path } }) => {
            // A configuration backup is the platform's, deleting it takes away the copy of every tenant.
            const configBackup = await configBackupRefusal(ctx, id, path);
            if (configBackup) return configBackup;
            if (!(await storageService.deleteFile(id, path))) return refuse(500, "Failed to delete file");
            await auditService.logFor(ctx, AUDIT_ACTIONS.DELETE, AUDIT_RESOURCES.BACKUP, { ...(await backupAuditDetails(id, path)) }, id);
            refreshStats(id);
            return Response.json({ success: true });
        },
    });

    /**
     * Applies one action to several backups on a destination.
     *
     * Lock lives here rather than staying a Server Action so that bulk lock is reachable with
     * an API key on the same terms as bulk delete. The single-file `lockBackup` action is
     * unchanged.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/files/bulk",
        requires: PERMISSIONS.STORAGE.DELETE,
        body: z.object({ action: z.enum(["delete", "lock", "unlock"]), paths: z.array(BackupPathSchema).min(1).max(BULK_REQUEST_LIMIT) }),
        // A path that leaves the destination says so, see `backupPathIssue`.
        invalid: (error) => error.issues.find((issue) => issue.code === "custom")?.message ?? "Invalid request body",
        failure: "The bulk action failed. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: { action, paths } }) => {
            // A configuration backup is the platform's, refused on its own row, the rest goes on.
            const { allowed, refused } = await configBackupSelection(ctx, id, paths);
            const done = allowed.length === 0
                ? emptyBulkResult()
                : action === "delete" ? await deleteBackupsBulk(id, allowed) : await setBackupsLocked(id, allowed, action === "lock");
            const result = { succeeded: done.succeeded, failed: [...refused, ...done.failed] };

            const destination = await destinationAuditName(id);
            await auditService.logFor(ctx, action === "delete" ? AUDIT_ACTIONS.DELETE : AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.BACKUP, {
                bulk: true,
                action,
                requested: paths.length,
                succeeded: result.succeeded.length,
                failed: result.failed.length,
                ...(destination ? { destination } : {}),
            }, id);
            if (action === "delete" && result.succeeded.length > 0) refreshStats(id);
            return Response.json({ success: true, data: result, message: summarizeBulkResult(result, BULK_LABELS[action]) });
        },
    });

    /** How much the destination held on each of the last `?days=`, a year at most. */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/:id/history",
        requires: PERMISSIONS.STORAGE.READ,
        query: z.object({ days: z.coerce.number().int().catch(30) }),
        failure: "The history of the destination could not be loaded. The log of DBackup has the details.",
        handler: async ({ params, query }) => Response.json({ success: true, data: await getStorageHistory(params.id, Math.min(Math.max(query.days || 30, 1), 365)) }),
    });

    /** Lists what a backup holds, its databases and its directory sources. A backup nobody holds the key for is answerable, so it is reported rather than listed as empty. */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/analyze",
        requires: READS_CONTENTS,
        body: z.object({ file: BackupPathSchema, type: z.string().nullish(), profileIdOverride: ProfileSchema.nullish() }),
        invalid: firstIssue,
        gone: missingIn,
        failure: "The backup could not be read. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body }) => {
            const configBackup = await configBackupRefusal(ctx, id, body.file);
            if (configBackup) return configBackup;
            return Response.json(await analyzeBackup(id, body.file, body.type ?? undefined, keyOf(body.profileIdOverride ?? undefined)));
        },
    });

    /**
     * Lists one directory level inside a backup, reading only the archive's index sidecar.
     *
     * Deliberately one level per request: a backup can hold hundreds of thousands of files, and
     * shipping the whole tree to the browser to render one folder would be far more expensive
     * than the lazy expansion the UI actually does.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/browse-archive",
        requires: READS_CONTENTS,
        body: z.object({
            /** Remote path of the backup archive, without any sidecar suffix. */
            file: BackupPathSchema,
            /** JobSource id of the directory source to browse. Omit to list the sources themselves. */
            jobSourceId: z.string().min(1).optional(),
            /** Directory to list, relative to that source's root. Omit for the root. */
            prefix: z.string().optional(),
            profileIdOverride: z.string().min(1).optional(),
        }),
        invalid: firstIssue,
        gone: missingIn,
        failure: "The backup could not be opened. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: { file, jobSourceId, prefix, profileIdOverride } }) => {
            const configBackup = await configBackupRefusal(ctx, id, file);
            if (configBackup) return configBackup;
            const listing = await browseArchive(id, file, { jobSourceId, prefix, keyOverride: keyOf(profileIdOverride) });
            return listing ? Response.json({ success: true, data: listing }) : refuse(502, "Could not read the backup's file index");
        },
    });

    /**
     * Checks whether a directory restore target already has content, for the Overwrite/Empty
     * badge in the restore UI. Answers "occupied" or "empty", or "unverified" when the storage
     * cannot list the path. The target may be a directory source as well as a destination, see
     * `findRestoreTarget`, and the check goes into the audit log as `path_check`.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/check-path",
        requires: PERMISSIONS.STORAGE.RESTORE,
        body: z.object({ path: z.string() }),
        invalid: "Invalid path",
        gone: STORAGE_GONE,
        failure: "The path could not be checked. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: { path } }) => {
            // A folder that leaves the connection answers 400 before anything is dialed, see `assertRestoreFolder`.
            assertRestoreFolder(path);
            // Written once the storage was asked. A storage the tenant may not use writes nothing.
            const name = await destinationAuditName(id, { roles: ANY_STORAGE_ROLE });
            return Response.json(await auditedProbe(ctx, "path_check", { record: { id, name }, path }, () => checkRestorePath(id, path)));
        },
    });

    /** Checks one backup against its checksum and keeps the result in its `.meta.json`, see `refuseCheck`. The audit log keeps who checked which backup. */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/verify",
        requires: PERMISSIONS.STORAGE.READ,
        body: z.object({ file: BackupPathSchema }),
        invalid: firstIssue,
        gone: DESTINATION_GONE,
        failure: "The backup could not be checked. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: { file } }) => {
            const refused = await refuseCheck(ctx, id, file);
            if (refused) return refused;
            const result = await verificationService.verifyFile(id, file, "manual");
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.BACKUP, { action: "verify", ...(await backupAuditDetails(id, file)), status: result.status }, id);
            return Response.json({ success: true, data: result });
        },
    });

    /** Starts the same check as a run in History and answers with the run at once. */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/verify-async",
        requires: PERMISSIONS.STORAGE.READ,
        body: z.object({ file: BackupPathSchema }),
        invalid: firstIssue,
        gone: DESTINATION_GONE,
        failure: "The check of the backup could not be started. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: { file } }) => {
            const refused = await refuseCheck(ctx, id, file);
            if (refused) return refused;
            const startedBy = (await userService.nameOf(ctx.userId)) ?? "Manual";
            // One copy is a check of copies with one entry, so it runs, logs and notifies the same way.
            const { executionId } = await startCopyVerification([{ destinationId: id, file }], startedBy);
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.BACKUP, { action: "verify", ...(await backupAuditDetails(id, file)), executionId }, id);
            return Response.json({ success: true, executionId });
        },
    });
}
