import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { assertRestoreFolder } from "@/lib/archive/remote-paths";
import { checkAnyPermissionWithContext, checkPermissionWithContext } from "@/lib/auth/access-control";
import { consumeSelectionDownloadToken, generateSelectionDownloadToken } from "@/lib/auth/download-tokens";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { namedTenants } from "@/lib/core/audit-tenants";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { getErrorMessage, PermissionError, wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";
import { configBackupRefusal } from "@/lib/server/config-backup-guard";
import { configBackupTargetRefusal, configBackupTargetResponse } from "@/lib/server/config-backup-target-guard";
import { refusalStatus } from "@/lib/server/permission-refusal";
import { runAsTenant } from "@/lib/tenant/context";
import { auditService } from "@/services/audit-service";
import { openArchiveDownload, planArchiveDownload } from "@/services/restore/archive-download";
import { planFileRestore, restoreFilesToStorage, type FileRestoreInput } from "@/services/restore/file-restore";
import { restoreService, type RestoreInput } from "@/services/restore/restore-service";
import { backupAuditDetails, fileRestoreTarget, restoreAuditDetails } from "@/services/storage/backup-audit";
import { userService } from "@/services/user/user-service";
import { apiRoute, BackupPathSchema, firstIssue, refuse } from "../api-route";
import { archiveResponse } from "./download-links";

registerAdapters();

const log = logger.child({ route: "restores" });

/**
 * What a restore takes. The shape of the two mappings is checked by the service, which reads both
 * forms of `databaseMapping` and says which entry is wrong.
 */
const RestoreSchema = z.object({
    file: BackupPathSchema,
    /** Anything unrecognised restores everything, same as omitting it. */
    scope: z.enum(["databases", "files"]).optional().catch(undefined),
    targetSourceId: z.string().nullish(),
    targetDatabaseName: z.string().nullish(),
    databaseMapping: z.custom<RestoreInput["databaseMapping"]>().optional(),
    directoryMapping: z.custom<RestoreInput["directoryMapping"]>((value) => Array.isArray(value)).optional().catch(undefined),
    /** Patterns whose matching files are skipped. Anything that is no list of texts is ignored. */
    excludePatterns: z.array(z.unknown()).transform((patterns) => patterns.filter((one) => typeof one === "string")).optional().catch(undefined),
    privilegedAuth: z.object({ user: z.string().optional(), password: z.string().optional() }).nullish(),
    /** The run happens in the background, so a key it cannot resolve has nobody to ask. Whatever was answered on the restore page is carried into it. */
    profileIdOverride: z.string().nullish(),
    /** Databases customers hold now on a shared server go back only once this is true. */
    overwriteCustomerDatabases: z.unknown().optional(),
    /** SQLite and Firebird: a file the connection does not save is replaced only once this is true. */
    overwriteUnsavedFiles: z.unknown().optional(),
    addToConnection: z.unknown().optional(),
});

/** Whether a folder stays inside its connection, see `assertRestoreFolder`. */
function staysInside(basePath: string): boolean {
    try {
        assertRestoreFolder(basePath);
        return true;
    } catch {
        return false;
    }
}

const RestoreFilesSchema = z.object({
    file: BackupPathSchema,
    /** Omit together with `databases` to restore the complete snapshot. An entry without paths means that whole source. */
    selections: z.array(z.object({ src: z.string().min(1), paths: z.array(z.string().min(1)).min(1).optional() })).min(1).optional(),
    /** Database dumps to download, by name. Exactly one and no `selections` downloads that dump on its own, anything else a tar.gz. */
    databases: z.array(z.string().min(1)).min(1).optional(),
    target: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("download") }),
        z.object({ kind: z.literal("origin") }),
        // A folder that leaves the connection, by `..` or a part a storage reads as one, see `cleanPath`.
        z.object({ kind: z.literal("storage"), configId: z.string().min(1), basePath: z.string().min(1).refine(staysInside, "The target folder leaves its connection.") }),
    ]),
    /** Glob patterns whose matching files are left out of the restore entirely. */
    excludePatterns: z.array(z.string()).optional(),
    /** Resolve the selection and report its size without restoring anything. */
    dryRun: z.boolean().optional(),
    /** Vault profile to open the backup with, when the one it names does not fit. */
    profileIdOverride: z.string().min(1).optional(),
    /**
     * Validate the selection and hand back a token instead of the bytes, so the browser can
     * fetch the archive itself via GET and stream it to disk. Download targets only.
     */
    prepare: z.boolean().optional(),
}).refine((body) => !body.databases || body.target.kind === "download", {
    message: "Database dumps can only be downloaded, not written to a storage destination",
    path: ["databases"],
});

/** The restore of a backup into its servers and folders, and of picked files out of one. */
export function restoreRoutes(app: FastifyInstance): void {
    /** Starts a restore in the background and answers with its run. */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/restore",
        requires: PERMISSIONS.STORAGE.RESTORE,
        body: RestoreSchema,
        invalid: firstIssue,
        failure: "The restore could not be started. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body }) => {
            const { file, scope, databaseMapping, directoryMapping } = body;
            // A configuration backup goes back through the configuration restore, only for a platform admin.
            const configBackup = await configBackupRefusal(ctx, id, file);
            if (configBackup) return configBackup;

            const targetSourceId = body.targetSourceId || undefined;
            const targetDatabaseName = body.targetDatabaseName ?? undefined;
            const startedBy = (await userService.nameOf(ctx.userId)) ?? "Unknown";
            let result: Awaited<ReturnType<typeof restoreService.restore>>;
            try {
                result = await restoreService.restore({
                    storageConfigId: id,
                    file,
                    scope,
                    targetSourceId,
                    targetDatabaseName,
                    databaseMapping,
                    directoryMapping,
                    excludePatterns: body.excludePatterns,
                    privilegedAuth: body.privilegedAuth ?? undefined,
                    ...(body.profileIdOverride ? { keyOverride: { profileId: body.profileIdOverride } } : {}),
                    triggerInfo: { type: "Manual", label: startedBy },
                    overwriteCustomerDatabases: body.overwriteCustomerDatabases === true,
                    overwriteUnsavedFiles: body.overwriteUnsavedFiles === true,
                    addToConnection: body.addToConnection === true,
                }, ctx);
            } catch (error: unknown) {
                if (refusalStatus(error)) throw error;
                // The check before the start says what is wrong with the target, like a server that is too old.
                log.error("A restore could not be started", { storageId: id }, wrapError(error));
                return refuse(500, getErrorMessage(error));
            }

            // Written once the restore was accepted and runs, with where it goes and what it picked.
            const { overwritten = [], fileTargets, ...answer } = result;
            const details = await restoreAuditDetails({
                destinationId: id, file, executionId: result.executionId, scope, targetSourceId, targetDatabaseName, databaseMapping, directoryMapping, fileTargets,
            });
            // The customers whose databases it overwrote, which their own History never shows, with
            // their ids, so the log of the home tenant shows the entry only to whoever reaches them all.
            const customers = [...new Set((overwritten ?? []).map((entry) => entry.customer))].sort((a, b) => a.localeCompare(b));
            const named = customers.length > 0 ? { customers, ...namedTenants((overwritten ?? []).map((entry) => entry.tenantId)) } : {};
            await auditService.logFor(ctx, AUDIT_ACTIONS.RESTORE, AUDIT_RESOURCES.BACKUP, { ...details, ...named }, id);
            return Response.json(answer, { status: 202 });
        },
    });

    /**
     * Restores selected files out of a backup.
     *
     * A `download` target streams a gzipped tar straight to the client. It is streamed rather
     * than assembled first because a selection can exceed both RAM and free disk on the host,
     * and the user should see bytes moving immediately.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/restore-files",
        signedIn: "the target decides between the right to download and the one to restore, checked in the handler",
        body: RestoreFilesSchema,
        invalid: firstIssue,
        failure: "The files could not be restored. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: { file, selections, databases, target, excludePatterns, dryRun, prepare, profileIdOverride } }) => {
            // A download only reads the backup, so it needs the download permission. Writing
            // files back into a storage destination is a restore and is gated accordingly. A dry run
            // only counts what a pick holds, which the restore page asks for before a restore, so
            // either permission may ask for one.
            if (dryRun) checkAnyPermissionWithContext(ctx, [PERMISSIONS.STORAGE.RESTORE, PERMISSIONS.STORAGE.DOWNLOAD]);
            else checkPermissionWithContext(ctx, target.kind === "download" ? PERMISSIONS.STORAGE.DOWNLOAD : PERMISSIONS.STORAGE.RESTORE);
            const configBackup = await configBackupRefusal(ctx, id, file);
            if (configBackup) return configBackup;
            // Files written into the destination of the configuration backup change what it holds.
            if (target.kind === "storage") {
                const locked = await configBackupTargetResponse(ctx, { connectionIds: [target.configId] });
                if (locked) return locked;
            }

            const input: FileRestoreInput = {
                storageConfigId: id, file, selections, databases, excludePatterns, target,
                ...(profileIdOverride ? { keyOverride: { profileId: profileIdOverride } } : {}),
                // The same for the origin, whose connections the archive names: a directory source of
                // a job may be the destination of the configuration backup.
                checkTargets: async (connectionIds) => {
                    const message = await configBackupTargetRefusal(ctx, { connectionIds });
                    if (message) throw new PermissionError("platform admin", { message });
                },
                // Docker volumes and the files of the configuration backup depend on who restores.
                caller: ctx,
            };
            if (dryRun) return Response.json({ success: true, data: await planFileRestore(input) });

            if (target.kind === "download") {
                if (prepare) {
                    // Resolving the plan here is what makes the handoff safe to hand to the browser:
                    // a selection that matches nothing, or a snapshot missing an archive of its
                    // chain, fails now - as a message the user can read - instead of halfway into a
                    // download the browser has already started writing to disk.
                    const { fileName, contentType, ...plan } = await planArchiveDownload(input);
                    // The tenant goes with it, since the browser collects it with a request of its own.
                    const token = generateSelectionDownloadToken({
                        storageId: id, file, userId: ctx.userId, fileName, contentType,
                        ...(ctx.tenantId ? { tenantId: ctx.tenantId } : {}),
                        ...(ctx.apiKeyId ? { apiKeyId: ctx.apiKeyId } : {}),
                        selections, databases, excludePatterns, profileIdOverride,
                    });
                    return Response.json({ success: true, data: { token, fileName, ...plan } });
                }
                const download = await openArchiveDownload(input);
                await auditService.logFor(ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.BACKUP, { action: "file_restore_download", ...(await backupAuditDetails(id, file)), selections, databases }, id);
                return archiveResponse(download);
            }

            const result = await restoreFilesToStorage(input);
            const [backup, into] = await Promise.all([backupAuditDetails(id, file), fileRestoreTarget(target)]);
            await auditService.logFor(ctx, AUDIT_ACTIONS.RESTORE, AUDIT_RESOURCES.BACKUP, { action: "file_restore", ...backup, ...into, restored: result.restored, failed: result.failed.length }, id);
            const complete = result.failed.length === 0;
            return Response.json({ success: complete, data: result, message: `Restored ${result.restored} file(s)${complete ? "" : `, ${result.failed.length} failed`}` });
        },
    });

    /**
     * Serves a download prepared by POST, for the browser to fetch on its own.
     *
     * This exists so the archive never passes through the page: the browser's download manager
     * writes the response straight to disk and shows its own progress, which is the only way a
     * selection larger than the machine's RAM can be downloaded at all.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/:id/restore-files",
        requires: PERMISSIONS.STORAGE.DOWNLOAD,
        query: z.object({ token: z.string().optional() }),
        failure: "The download could not be prepared. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, query: { token } }) => {
            // Only the request of the tenant and the API key that prepared it collects it, so the right
            // checked here held for the tenant of the backup.
            const claim = token ? consumeSelectionDownloadToken(token, ctx.userId, { tenantId: ctx.tenantId, apiKeyId: ctx.apiKeyId }) : null;
            if (!claim || claim.storageId !== id) return refuse(410, "This download link has expired. Start the download again.");

            const { selections, databases, excludePatterns, profileIdOverride, fileName } = claim.selection;
            const open = () => openArchiveDownload({
                storageConfigId: id, file: claim.file, selections, databases, excludePatterns, target: { kind: "download" },
                ...(profileIdOverride ? { keyOverride: { profileId: profileIdOverride } } : {}),
            });
            // Served in the tenant it was prepared in, whose view of the destination its path is in.
            const download = claim.tenantId ? await runAsTenant(claim.tenantId, open) : await open();
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.BACKUP, { action: "file_restore_download", ...(await backupAuditDetails(id, claim.file)), selections, databases }, id);
            // The name the prepare step promised, so the browser saves what the user was shown.
            return archiveResponse({ ...download, fileName });
        },
    });
}
