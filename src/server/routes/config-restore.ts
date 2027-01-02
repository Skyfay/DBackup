import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AuthContext } from "@/lib/auth/access-control";
import { consumeFileDownloadToken, generateFileDownloadToken, markTokenUsed } from "@/lib/auth/download-tokens";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { CONFIG_UPLOAD_MAX_BYTES, CONFIG_UPLOAD_TOO_BIG } from "@/lib/core/config-upload";
import { ServiceError } from "@/lib/logging/errors";
import { DATABASE_BUSY } from "@/lib/server/database-maintenance";
import { tempFileDownloadResponse } from "@/lib/server/temp-file-response";
import { readFormWithin } from "@/lib/server/upload-size";
import { auditService } from "@/services/audit-service";
import { createDownloadCopy } from "@/services/config/database-copy";
import { applyCheckedRestore, checkStoredBackup, checkUploadedBackup, hasNoAccountYet, keyOverride } from "@/services/config/restore-flow";
import { platformLogFor } from "@/services/system/settings-save";
import { apiRoute, BackupPathSchema, firstIssue, readBody, refuse } from "../api-route";

const CHECK_FAILED = "The backup could not be read. The log of DBackup has the details.";
const RESTORE_FAILED = "The restore failed. The log of DBackup has the details.";
const DOWNLOAD_FAILED = "Failed to prepare the database download. See the server log for details.";
const NO_CHECKED_BACKUP = "No checked backup given";

const TokenSchema = z.object({ token: z.string().min(1) });

/**
 * Who restores a configuration backup. A restore writes the whole database, every tenant, user and
 * sign-in provider, so it could make anyone a platform admin: beside the right to change the
 * settings it needs a signed-in platform admin, never an API key, checked before the body is read.
 */
const refuseRestorer = (ctx: AuthContext) =>
    ctx.isPlatformAdmin && ctx.authMethod === "session" ? null : refuse(403, "Only a platform admin restores a configuration backup.");

/**
 * Who downloads the database. Deliberately stricter than any permission: the file holds every user's
 * password hash and all stored credentials, so a copy is enough to take over the instance. The live
 * sessions and verification codes are left out of it (`createDownloadCopy`). Only a platform admin
 * signed in with a session qualifies, which also rules out API keys.
 */
const refuseDownloader = (ctx: AuthContext) =>
    ctx.isPlatformAdmin && ctx.authMethod === "session" ? null : refuse(403, "Only platform admins can download the database.");

/**
 * Tokens for this download carry this in place of a storage id, so a database token can never be
 * redeemed against a storage download route and the other way round.
 */
const DATABASE_DOWNLOAD_SCOPE = "dbackup-database";

/** Once an account exists, a restore goes through Settings. */
const refuseOnceSetUp = async () =>
    (await hasNoAccountYet()) ? null : refuse(403, "DBackup has an account already. Sign in and restore under Settings.");

const text = (value: FormDataEntryValue | null) => (typeof value === "string" && value ? value : null);

type Upload = Pick<Parameters<typeof checkUploadedBackup>[0], "backup" | "meta"> & { form: FormData };

/** The backup of an upload with its sidecar, or why it is refused. */
async function uploadedBackup(request: Request): Promise<{ upload: Upload; refused?: undefined } | { upload?: undefined; refused: Response }> {
    // Refused here with a sentence of its own. The server takes no body much bigger than this.
    const { form, tooLarge } = await readFormWithin(request, CONFIG_UPLOAD_MAX_BYTES);
    if (tooLarge) return { refused: refuse(413, CONFIG_UPLOAD_TOO_BIG) };
    const backup = form?.get("backupFile");
    if (!form || !(backup instanceof File)) return { refused: refuse(400, "No backup file provided") };
    const meta = form.get("metaFile");
    return { upload: { backup, meta: meta instanceof File ? meta : null, form } };
}

/** What a restore that ran answers. A copy of the database answers with `restarting` and DBackup ends a moment later, a file of an older version with what it could not bring back. */
const restored = (applied: Awaited<ReturnType<typeof applyCheckedRestore>>) =>
    Response.json({ success: true, data: applied.kind === "database" ? { restarting: true } : { notes: applied.notes } });

/** The configuration of DBackup itself: its restore in two steps, under Settings and on the sign-up page, and the download of its database. */
export function configRestoreRoutes(app: FastifyInstance): void {
    /** Step one from a file: opens and checks an uploaded configuration backup and answers with what it holds and the token its restore takes. */
    apiRoute(app, {
        method: "POST",
        url: "/api/settings/config-backup/restore",
        requires: PERMISSIONS.SETTINGS.WRITE,
        failure: CHECK_FAILED,
        handler: async ({ ctx, request }) => {
            const denied = refuseRestorer(ctx);
            if (denied) return denied;
            const { upload, refused } = await uploadedBackup(request);
            if (refused) return refused;
            const { form, ...files } = upload;
            const checked = await checkUploadedBackup(
                { ...files, keyHex: text(form.get("encryptionKeyHex")), profileId: text(form.get("encryptionProfileIdOverride")) },
                { userId: ctx.userId },
            );
            return Response.json({ success: true, data: checked });
        },
    });

    /** Step one for a configuration backup at a destination, as the Backups page opens it: reads and checks the file on the server, so no upload limit applies. */
    apiRoute(app, {
        method: "POST",
        url: "/api/settings/config-backup/restore/destination",
        requires: PERMISSIONS.SETTINGS.WRITE,
        failure: CHECK_FAILED,
        handler: async ({ ctx, request }) => {
            const denied = refuseRestorer(ctx);
            if (denied) return denied;
            const { body, refused } = await readBody(request, z.object({
                destinationId: z.string().min(1),
                file: BackupPathSchema,
                keyHex: z.string().optional(),
                profileId: z.string().optional(),
            }), firstIssue);
            if (refused) return refused;
            const checked = await checkStoredBackup(body.destinationId, body.file, keyOverride(body.keyHex, body.profileId), { userId: ctx.userId });
            return Response.json({ success: true, data: checked });
        },
    });

    /** Step two: restores a backup step one checked, see `restored`. */
    apiRoute(app, {
        method: "POST",
        url: "/api/settings/config-backup/restore/apply",
        requires: PERMISSIONS.SETTINGS.WRITE,
        failure: RESTORE_FAILED,
        handler: async ({ ctx, request }) => {
            const denied = refuseRestorer(ctx);
            if (denied) return denied;
            const { body, refused } = await readBody(request, TokenSchema, NO_CHECKED_BACKUP);
            if (refused) return refused;
            const applied = await applyCheckedRestore(body.token, { userId: ctx.userId });
            // A copy of the database carries its own entry of this, the one here goes with the database of now.
            await auditService.log(ctx.userId, AUDIT_ACTIONS.RESTORE, AUDIT_RESOURCES.SYSTEM, { action: "config_restore", file: applied.fileName, kind: applied.kind }, undefined, platformLogFor(ctx));
            return restored(applied);
        },
    });

    /**
     * Step one on the sign-up page of a new DBackup. Public only while no account exists: it is the
     * moment anyone who reaches the page may create the first account, which grants everything too.
     * Once an account exists it answers 403 before it reads the body.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/setup/restore",
        open: "answers only while no account exists",
        failure: CHECK_FAILED,
        handler: async ({ request }) => {
            const denied = await refuseOnceSetUp();
            if (denied) return denied;
            const { upload, refused } = await uploadedBackup(request);
            if (refused) return refused;
            const { form, ...files } = upload;
            return Response.json({ success: true, data: await checkUploadedBackup({ ...files, keyHex: text(form.get("encryptionKeyHex")) }, "setup") });
        },
    });

    /**
     * Step two on the sign-up page, public like step one, which it checks again: an account made in
     * between ends it. There is nobody to write an audit entry for, a copy of the database carries one
     * of its own.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/setup/restore/apply",
        open: "answers only while no account exists",
        failure: RESTORE_FAILED,
        handler: async ({ request }) => {
            const denied = await refuseOnceSetUp();
            if (denied) return denied;
            const { body, refused } = await readBody(request, TokenSchema, NO_CHECKED_BACKUP);
            return refused ?? restored(await applyCheckedRestore(body.token, "setup"));
        },
    });

    /**
     * Prepares a consistent copy of the database and returns a single-use token for it.
     *
     * Two steps so the browser fetches the file itself and writes it straight to disk, and so a
     * refusal (for example a backup still running) reaches the page as a readable error.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/settings/database/download",
        signedIn: "a platform admin with a session only, stricter than any permission",
        failure: DOWNLOAD_FAILED,
        handler: async ({ ctx }) => {
            const denied = refuseDownloader(ctx);
            if (denied) return denied;
            let snapshot: Awaited<ReturnType<typeof createDownloadCopy>>;
            try {
                snapshot = await createDownloadCopy();
            } catch (error: unknown) {
                if (error instanceof ServiceError && error.code === DATABASE_BUSY) return refuse(409, error.message);
                throw error;
            }
            const { fileName, sizeBytes, tempFile } = snapshot;
            await auditService.log(ctx.userId, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.SYSTEM, { action: "database_download", sizeBytes }, undefined, platformLogFor(ctx));
            const token = generateFileDownloadToken({ storageId: DATABASE_DOWNLOAD_SCOPE, file: fileName, userId: ctx.userId, tempFile, fileName, contentType: "application/vnd.sqlite3" });
            return Response.json({ success: true, data: { token, fileName, sizeBytes } });
        },
    });

    /** Streams a prepared copy. Only the user who prepared it can collect it. */
    apiRoute(app, {
        method: "GET",
        url: "/api/settings/database/download",
        signedIn: "a platform admin with a session only, stricter than any permission",
        query: z.object({ token: z.string().optional() }),
        failure: DOWNLOAD_FAILED,
        handler: async ({ ctx, query: { token } }) => {
            const denied = refuseDownloader(ctx);
            if (denied) return denied;
            const claim = token ? consumeFileDownloadToken(token, ctx.userId) : null;
            if (!token || !claim || claim.storageId !== DATABASE_DOWNLOAD_SCOPE) return refuse(410, "This download has expired. Start it again.");
            markTokenUsed(token);
            return tempFileDownloadResponse(claim.localFile.tempFile, claim.localFile.fileName, claim.localFile.contentType);
        },
    });
}
