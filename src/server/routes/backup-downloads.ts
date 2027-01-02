import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import type { AuthContext } from "@/lib/auth/access-control";
import { consumeFileDownloadToken, generateFileDownloadToken, markTokenUsed } from "@/lib/auth/download-tokens";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { getErrorMessage } from "@/lib/logging/errors";
import { backupPathRefusal, configBackupRefusal } from "@/lib/server/config-backup-guard";
import { tempFileDownloadResponse } from "@/lib/server/temp-file-response";
import { auditService } from "@/services/audit-service";
import { backupAuditDetails } from "@/services/storage/backup-audit";
import { dropFetched, fetchBackup, type FetchedBackup } from "@/services/storage/fetched-backup";
import { apiRoute, BackupPathSchema, firstIssue, refuse } from "../api-route";

registerAdapters();

const DOWNLOAD_FAILED = "The download failed. The log of DBackup has the details.";
const BACKUP_GONE = "The backup was not found.";

const sent = ({ tempFile, fileName, contentType }: FetchedBackup) => tempFileDownloadResponse(tempFile, fileName, contentType);

/**
 * Fetches a backup for the caller and notes it in the audit log, with the dump of a seekable archive
 * when one was picked. A prepared download is noted when it is prepared, collecting it with the
 * token adds nothing.
 */
async function fetchNoted(ctx: AuthContext, storageId: string, file: string, decrypt: boolean, options: { rawKeyHex?: string; profileIdOverride?: string; database?: string }): Promise<FetchedBackup> {
    const fetched = await fetchBackup(storageId, file, decrypt, { ...options, caller: ctx });
    try {
        await auditService.logFor(ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.BACKUP, {
            action: "download",
            ...(await backupAuditDetails(storageId, file)),
            ...(options.database ? { databases: [options.database] } : {}),
        }, storageId);
        return fetched;
    } catch (error: unknown) {
        await dropFetched(fetched.tempFile);
        throw error;
    }
}

/** The download of a whole backup or one of its dumps, for the browser and for an API key. */
export function backupDownloadRoutes(app: FastifyInstance): void {
    /**
     * Downloads the backup `?file=` names, decrypted with `?decrypt=true`, or the finished file of a
     * prepare step with `?token=`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/:id/download",
        requires: PERMISSIONS.STORAGE.DOWNLOAD,
        query: z.object({
            token: z.string().optional(),
            file: z.string().optional(),
            decrypt: z.string().optional(),
            profileIdOverride: z.string().optional(),
            /** Which database dump a decrypted download of a seekable archive should contain. */
            database: z.string().optional(),
        }),
        gone: BACKUP_GONE,
        failure: DOWNLOAD_FAILED,
        handler: async ({ ctx, params: { id }, query: { token, file = "", decrypt, profileIdOverride, database } }) => {
            // A token means the work already happened in a prepare step: fetching, and decrypting
            // if it was needed. All that is left is handing the finished file to the browser, which
            // is what keeps a large backup out of the tab's memory.
            if (token) {
                // Only the request of the tenant and the API key that prepared it collects it, so the
                // right checked here held for the tenant of the file.
                const claim = consumeFileDownloadToken(token, ctx.userId, { tenantId: ctx.tenantId, apiKeyId: ctx.apiKeyId });
                if (!claim || claim.storageId !== id) return refuse(410, "This download has expired. Start it again.");
                markTokenUsed(token);
                return sent(claim.localFile);
            }

            // A path that leaves the destination answers 400, and so does none, see `assertBackupPath`.
            const refused = backupPathRefusal(file) ?? await configBackupRefusal(ctx, id, file);
            if (refused) return refused;
            try {
                return sent(await fetchNoted(ctx, id, file, decrypt === "true", { profileIdOverride, database }));
            } catch (error: unknown) {
                // A storage says in words of its own that a file is not there.
                if (getErrorMessage(error).includes("not found")) return refuse(404, BACKUP_GONE);
                throw error;
            }
        },
    });

    /** Downloads a backup decrypted, with a key of the vault or with the raw key of a manual recovery. */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/download",
        requires: PERMISSIONS.STORAGE.DOWNLOAD,
        body: z.object({
            file: BackupPathSchema,
            /** Omit when the key comes from the vault, only a manual recovery supplies one. */
            rawKeyHex: z.string().regex(/^[0-9a-fA-F]{64}$/, "Must be a 64-character hex string (32 bytes).").optional(),
            /** Decrypt with a different vault profile than the one recorded in the backup. */
            profileIdOverride: z.string().min(1).optional(),
            /** For a seekable archive, the database dump to download. Optional when it holds only one. */
            database: z.string().min(1).optional(),
            /**
             * Fetch and decrypt into a temp file and return a token, rather than the bytes. The
             * browser then collects the finished file itself, so it never passes through the page.
             */
            prepare: z.boolean().optional(),
        }),
        invalid: firstIssue,
        gone: BACKUP_GONE,
        failure: DOWNLOAD_FAILED,
        handler: async ({ ctx, params: { id }, body: { file, prepare, ...options } }) => {
            const configBackup = await configBackupRefusal(ctx, id, file);
            if (configBackup) return configBackup;
            const fetched = await fetchNoted(ctx, id, file, true, options);
            if (!prepare) return sent(fetched);
            // The temp file now belongs to the token: the GET that collects it deletes it, and the
            // token sweeper cleans up one that is never collected.
            const token = generateFileDownloadToken({
                storageId: id,
                file,
                userId: ctx.userId,
                ...(ctx.tenantId ? { tenantId: ctx.tenantId } : {}),
                ...(ctx.apiKeyId ? { apiKeyId: ctx.apiKeyId } : {}),
                ...fetched,
            });
            return Response.json({ success: true, data: { token } });
        },
    });
}
