import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { tenantOf } from "@/lib/auth/access-control";
import { makerMayDownload } from "@/lib/auth/download-maker";
import { claimLinkToken, generateLinkToken, linkStatus, markTokenUsed, releaseLinkToken } from "@/lib/auth/download-tokens";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { clientAddress } from "@/lib/core/client-address";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { configBackupLinkRefusal } from "@/lib/server/config-backup-guard";
import { attachmentDisposition } from "@/lib/server/content-disposition";
import { serviceRefusal } from "@/lib/server/permission-refusal";
import { tempFileDownloadResponse } from "@/lib/server/temp-file-response";
import { runAsTenant } from "@/lib/tenant/context";
import { auditService } from "@/services/audit-service";
import { openArchiveDownload, planArchiveDownload, type ArchiveDownload } from "@/services/restore/archive-download";
import { EncryptionDowngradeError } from "@/services/restore/recorded-encryption";
import { findDestinationPath } from "@/services/sharing/destination-access";
import { backupAuditDetails } from "@/services/storage/backup-audit";
import { fetchBackup } from "@/services/storage/fetched-backup";
import { apiRoute, BackupPathSchema, firstIssue, refuse } from "../api-route";

registerAdapters();

const log = logger.child({ route: "download-links" });

const LINK_FAILED = "The download link could not be made. The log of DBackup has the details.";
const DESTINATION_GONE = "Destination not found";

/** The answer with an archive packed while it is sent, with whatever length is known up front. */
export function archiveResponse(download: ArchiveDownload): Response {
    const body: NodeReadableStream = Readable.toWeb(download.stream as Readable);
    return new Response(body as unknown as ReadableStream, {
        headers: {
            "Content-Type": download.contentType,
            "Content-Disposition": attachmentDisposition(download.fileName),
            // A tar.gz is produced on the fly, so only a single dump has a known length.
            ...(download.contentLength !== undefined ? { "Content-Length": String(download.contentLength) } : {}),
            "Cache-Control": "no-store",
        },
    });
}

/**
 * Spends the link once the last byte left, and hands it back when the transfer broke off, so
 * the same command can simply run again within the five minutes.
 */
function settleWhenDone(stream: NodeJS.ReadableStream, token: string, onFetched: () => void): void {
    let finished = false;
    stream.on("end", () => {
        finished = true;
        onFetched();
    });
    stream.on("close", () => {
        if (!finished) releaseLinkToken(token);
    });
    stream.on("error", () => releaseLinkToken(token));
}

type LinkData = NonNullable<ReturnType<typeof claimLinkToken>>;

/** Serves what a claimed link names, in the tenant it was made in. The link is spent or handed back by what the transfer does. */
async function serveLink(token: string, link: LinkData, request: Request): Promise<Response> {
    const { tenantId, storageId, file, decrypt, database, pick, createdBy, apiKeyId } = link;
    const from = clientAddress(request.headers) ?? undefined;
    const userAgent = request.headers.get("user-agent");
    const fetched = () => {
        markTokenUsed(token, from);
        if (!createdBy) return;
        // The entry belongs to the maker of the link and says where it was fetched from. It is
        // written after the response went out, so the address and browser are handed over,
        // as the origin of the entry and never in its details, where `originShown` decides
        // who sees them.
        void backupAuditDetails(storageId, file).then((backup) => auditService.log(
            createdBy, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.BACKUP,
            { action: "download_link", ...backup, databases: pick?.databases ?? (database ? [database] : undefined), selections: pick?.selections },
            storageId,
            // A link made with an API key names that key, like every entry of a request with one.
            { ipAddress: from ?? null, userAgent, tenantId, apiKeyId: apiKeyId ?? null }
        ));
    };

    if (pick) {
        // Streamed like a browser download of the same pick, so the first byte leaves at
        // once and nothing waits on the disk of this host.
        const download = await openArchiveDownload({
            storageConfigId: storageId, file, databases: pick.databases, selections: pick.selections, target: { kind: "download" },
            ...(pick.profileIdOverride ? { keyOverride: { profileId: pick.profileIdOverride } } : {}),
        });
        settleWhenDone(download.stream, token, fetched);
        return archiveResponse(download);
    }

    const backup = await fetchBackup(storageId, file, decrypt, { database });
    // Opened without following a link, like every other download of a temp file, see
    // `downloaded-file.ts`. It removes the file once sent, failed or cancelled.
    return tempFileDownloadResponse(backup.tempFile, backup.fileName, backup.contentType, (stream) => settleWhenDone(stream, token, fetched));
}

/** The links that download a backup without a session, for wget, curl or PowerShell on another host. */
export function downloadLinkRoutes(app: FastifyInstance): void {
    /** Makes a link that downloads a backup, or part of one. It works for one complete download within five minutes. */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/:id/download-url",
        requires: PERMISSIONS.STORAGE.DOWNLOAD,
        body: z.object({
            file: BackupPathSchema,
            /** False keeps the file as it is stored, encrypted when the job encrypts. */
            decrypt: z.boolean().default(true),
            /** The one dump a decrypted link of a seekable archive holds, for older callers. */
            database: z.string().min(1).optional(),
            /** Several dumps, folders or both out of a seekable archive, streamed as one dump or a tar.gz. */
            databases: z.array(z.string().min(1)).min(1).optional(),
            selections: z.array(z.object({ src: z.string().min(1), paths: z.array(z.string().min(1)).min(1).optional() })).min(1).optional(),
            /** Vault profile to open the backup with, when the one it names does not fit. */
            profileIdOverride: z.string().min(1).optional(),
        }),
        invalid: firstIssue,
        gone: DESTINATION_GONE,
        failure: LINK_FAILED,
        handler: async ({ ctx, params: { id }, body: { file, decrypt, database, databases, selections, profileIdOverride }, request }) => {
            const tenantId = tenantOf(ctx);
            // A link names a destination the tenant uses, own or provided, and a file in its view of
            // it, the way the download reads it, before it is made and noted.
            await findDestinationPath(id, file, tenantId);
            // A link is fetched without a session, which never gets a configuration backup.
            const configBackup = await configBackupLinkRefusal(id, file, tenantId);
            if (configBackup) return configBackup;

            let fileName: string | undefined;
            const pick = databases || selections ? { databases, selections, profileIdOverride } : undefined;
            if (pick) {
                // Opening the archive now reports a missing key or an empty pick while the dialog
                // can still ask, instead of on a server that only sees a failed download.
                ({ fileName } = await planArchiveDownload({
                    storageConfigId: id, file, databases, selections, target: { kind: "download" },
                    ...(profileIdOverride ? { keyOverride: { profileId: profileIdOverride } } : {}),
                }));
            }

            const { token, expiresAt } = generateLinkToken({
                tenantId, storageId: id, file, userId: ctx.userId, ...(ctx.apiKeyId ? { apiKeyId: ctx.apiKeyId } : {}),
                decrypt: pick ? true : decrypt, database, pick,
            });
            const url = `${request.headers.get("origin") || ""}/api/storage/public-download?token=${token}`;
            const dumps = databases ?? (database ? [database] : undefined);
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.BACKUP, {
                action: "download_link_created",
                ...(await backupAuditDetails(id, file)),
                ...(dumps ? { databases: dumps } : {}),
            }, id);
            return Response.json({
                success: true,
                data: { url, token, expiresAt, ...(fileName ? { fileName } : {}) },
                // Kept at the top for callers written before the data object.
                url,
                expiresIn: "5 minutes",
                singleUse: true,
            });
        },
    });

    /**
     * Whether a link was fetched yet, for the dialog that made it. Only its maker gets an answer,
     * so a token seen in a log tells nobody else anything.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/:id/download-url",
        requires: PERMISSIONS.STORAGE.DOWNLOAD,
        query: z.object({ token: z.string() }),
        invalid: "Missing token",
        gone: DESTINATION_GONE,
        failure: LINK_FAILED,
        handler: async ({ ctx, params, query }) => {
            // Only for the request that made it, in its tenant, with its API key and at its destination.
            const status = linkStatus(query.token, { userId: ctx.userId, tenantId: ctx.tenantId, apiKeyId: ctx.apiKeyId, storageId: params.id });
            // A link that ran out is removed from the store, so no answer reads as expired.
            return Response.json({ success: true, data: status ?? { state: "expired" } });
        },
    });

    /**
     * Downloads what a link names. Serves only what a single-use link from the route above names,
     * which a signed-in user with the download right made. The tokens other downloads hand to their
     * own session are refused, see `claimLinkToken`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/public-download",
        open: "for wget, curl or PowerShell on a host without a session, the single-use token of a link decides",
        query: z.object({ token: z.string() }),
        invalid: "Missing token",
        failure: "Download failed",
        handler: async ({ query: { token }, request }) => {
            const link = claimLinkToken(token);
            if (!link) {
                const spent = "This link is spent or ran out. Make a new one in DBackup.";
                return Response.json({ success: false, error: spent, message: spent }, { status: 401 });
            }
            try {
                // A link has no session, so it carries the tenant it was made in and is served there. Links
                // live five minutes in the memory of this process, so none made before an update, which
                // restarts it, is still open, and none goes without a tenant to the home tenant.
                const { tenantId, apiKeyId } = link;
                // Nothing else checks a permission now, so its maker is asked again whether they, or the
                // API key they made it with, may still download in that tenant.
                if (!(await makerMayDownload({ userId: link.createdBy, tenantId, ...(apiKeyId ? { apiKeyId } : {}) }))) {
                    releaseLinkToken(token);
                    return refuse(403, "Whoever made this link may no longer download backups there. Make a new one in DBackup.");
                }
                return await runAsTenant(tenantId, async () => {
                    // Never a configuration backup, whoever made the link.
                    const configBackup = await configBackupLinkRefusal(link.storageId, link.file, tenantId);
                    if (!configBackup) return serveLink(token, link, request);
                    releaseLinkToken(token);
                    return configBackup;
                });
            } catch (error: unknown) {
                releaseLinkToken(token);
                // A plain file where its run wrote an encrypted backup, which the sentence says without naming anything of it.
                if (error instanceof EncryptionDowngradeError) return serviceRefusal(error)!;
                // Any other reason, a refusal of a service too, stays in the log, since nobody signed in.
                log.error("A download through a link failed", {}, wrapError(error));
                return refuse(500, "Download failed");
            }
        },
    });
}
