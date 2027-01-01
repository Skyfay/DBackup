import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { assertConfigOffHost } from "@/lib/adapters/config-resolver";
import { cloudFolderPath } from "@/lib/adapters/definitions/shared";
import { isDriveFolderId } from "@/lib/adapters/storage/google-drive";
import { checkPermissionWithContext, tenantOf, type AuthContext } from "@/lib/auth/access-control";
import { getManagePermissionForAdapter } from "@/lib/auth/adapter-permissions";
import type { OAuthProvider } from "@/lib/auth/oauth-state";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { assertMayApplySavedLogin } from "@/lib/auth/saved-login-access";
import type { OAuthData } from "@/lib/core/credentials";
import { OAUTH_PROVIDER_NAMES } from "@/lib/core/oauth-result";
import { savedLoginRefusal } from "@/lib/server/config-backup-target-guard";
import { unauthorized } from "@/lib/server/unauthorized";
import { HOME_TENANT_ID } from "@/lib/tenant/home";
import { CloudDriveRefusal } from "@/services/adapters/cloud-drive-logins";
import { CLOUD_FOLDERS, googleDriveTrail } from "@/services/adapters/cloud-folders";
import { auditedProbe } from "@/services/adapters/probe-audit";
import { assertOffSharedLogins } from "@/services/adapters/shared-login";
import { getDecryptedCredentialData } from "@/services/auth/credential-service";
import { BlockedPathError, listLocalDirectory, listRemoteDirectory } from "@/services/system/filesystem-service";
import { apiRoute, refuse } from "../api-route";

registerAdapters();

const INVALID = "Invalid request";
const CredentialId = z.string().min(1).max(64);

/**
 * Asks a cloud drive with a saved login. The login is read on the server and never travels through
 * the browser. Only the connection form browses a drive by its saved login, for a person, so it takes
 * a session and the right to change destinations.
 */
async function askDrive(provider: OAuthProvider, ctx: AuthContext, credentialId: string, ask: (login: OAuthData) => Promise<object>): Promise<Response> {
    if (ctx.authMethod !== "session") return unauthorized();
    // Never with a saved login of the destination of the configuration backup, which would show
    // its folders to someone who may not change it.
    const locked = await savedLoginRefusal(ctx, credentialId);
    if (locked) return locked;
    // Nor with the saved login of a destination shared with customers: the drive holds their
    // folders, which the view of that destination hides and this list would not.
    await assertOffSharedLogins({ primaryCredentialId: credentialId });

    const login = (await getDecryptedCredentialData(credentialId, "OAUTH")) as OAuthData;
    if (!login?.clientId || !login?.clientSecret || !login?.refreshToken) return refuse(400, `${OAUTH_PROVIDER_NAMES[provider]} is not authorized. Please authorize first.`);
    try {
        // Written once the drive was asked, whether it answered or not.
        return Response.json({ success: true, data: await auditedProbe(ctx, "folder_browse", { adapterId: provider }, () => ask(login)) });
    } catch (error: unknown) {
        // The provider does not take the stored authorization anymore.
        if (!(error instanceof CloudDriveRefusal)) throw error;
        const sentence = `Failed to refresh token: ${error.status}`;
        return Response.json({ success: false, error: sentence, message: sentence }, { status: 401 });
    }
}

/**
 * The folders a picker shows. Every list answers in one shape, `{ currentPath, parentPath, entries }`
 * with a name, a type and a path each, and never the content of a file.
 */
export function folderRoutes(app: FastifyInstance): void {
    /**
     * Lists `?path=` on the machine DBackup runs on, for the file browser of a path field. The blocklist
     * of system paths lives in the service. Only for a platform admin with a session in the home tenant,
     * since only a platform admin adds a connection that reaches that machine, see `host-local.ts`. An
     * API key never acts as one.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/system/filesystem",
        signedIn: "only a platform admin with a session in the home tenant, checked in the handler",
        query: z.object({ path: z.string().default("/") }),
        gone: "Path not found",
        failure: "Failed to list directory",
        handler: async ({ ctx, query }) => {
            if (ctx.authMethod !== "session") return unauthorized();
            if (!ctx.isPlatformAdmin || ctx.tenantId !== HOME_TENANT_ID) return refuse(403, "Access denied");
            try {
                // Written once the browse ran, whether the folder was there or not.
                return Response.json({ success: true, data: await auditedProbe(ctx, "folder_browse", { local: true }, () => listLocalDirectory(query.path)) });
            } catch (error: unknown) {
                if (error instanceof BlockedPathError) return refuse(403, "Access denied");
                throw error;
            }
        },
    });

    /**
     * Lists a directory on a server over SFTP, for a path field of the connection form whose file
     * lives there, like an SQLite database in SSH mode. It logs in with the config of the form, so it
     * needs the right to change connections of that kind in one tenant, like the form itself, and the
     * config may not reach the server DBackup runs on for anyone but a platform admin, see `assertConfigOffHost`.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/system/filesystem/remote",
        signedIn: "the kind of the connection decides the right, checked in the handler",
        body: z.object({
            adapterId: z.string().optional(),
            config: z.record(z.string(), z.unknown()).nullish(),
            path: z.string().optional(),
            sshCredentialId: z.string().nullish(),
        }),
        invalid: INVALID,
        failure: "The folders could not be listed. The log of DBackup has the details.",
        // The server's own message, like a refused login or a missing folder, says what to fix.
        showsAdapterErrors: true,
        handler: async ({ ctx, body: { adapterId, config, path, sshCredentialId } }) => {
            const manage = adapterId ? getManagePermissionForAdapter(adapterId) : null;
            if (!adapterId || !manage) return refuse(400, "Unknown connection type");
            checkPermissionWithContext(ctx, manage);
            tenantOf(ctx);
            if (sshCredentialId) await assertMayApplySavedLogin(ctx, { adapterId, config: config ?? {} }, [sshCredentialId]);
            // The logins of the destination of the configuration backup never sign in to a host of the form.
            const locked = await savedLoginRefusal(ctx, sshCredentialId);
            if (locked) return locked;
            // A saved login is checked again once it lies over the config, see `overlayCredentialsOnConfig`.
            if (config) await assertConfigOffHost(adapterId, config);
            // Written once the browse ran, whether the server answered or not, like the test of a connection.
            const data = await auditedProbe(ctx, "folder_browse", { adapterId, host: config?.host }, () => listRemoteDirectory({ config, path, adapterId, sshCredentialId }));
            return Response.json({ success: true, data });
        },
    });

    /** The folders of Dropbox below `folderPath`, left out for the top. */
    apiRoute(app, {
        method: "POST",
        url: "/api/system/filesystem/dropbox",
        requires: PERMISSIONS.DESTINATIONS.WRITE,
        body: z.object({ credentialId: CredentialId, folderPath: cloudFolderPath.default("") }),
        invalid: INVALID,
        failure: "The Dropbox folders could not be listed. The log of DBackup has the details.",
        handler: ({ ctx, body }) => askDrive("dropbox", ctx, body.credentialId, (login) => CLOUD_FOLDERS.dropbox(login, body.folderPath)),
    });

    /**
     * The folders of Google Drive below the folder with the ID `folderId`, left out for My Drive, whose
     * `path` is an ID too. With `trail` the folders from the top down to it instead.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/system/filesystem/google-drive",
        requires: PERMISSIONS.DESTINATIONS.WRITE,
        body: z.object({
            credentialId: CredentialId,
            // Goes into a Drive query, so only an ID Google could have made passes, "" for My Drive.
            folderId: z.string().max(256).refine((id) => id === "" || isDriveFolderId(id), "Not a Google Drive folder ID").default(""),
            trail: z.boolean().optional(),
        }),
        invalid: INVALID,
        failure: "The Google Drive folders could not be listed. The log of DBackup has the details.",
        handler: ({ ctx, body: { credentialId, folderId, trail } }) => askDrive("google-drive", ctx, credentialId, async (login) =>
            trail ? { trail: await googleDriveTrail(login, folderId) } : CLOUD_FOLDERS["google-drive"](login, folderId)),
    });

    /** The folders of OneDrive below `folderPath`, left out for the top. */
    apiRoute(app, {
        method: "POST",
        url: "/api/system/filesystem/onedrive",
        requires: PERMISSIONS.DESTINATIONS.WRITE,
        body: z.object({ credentialId: CredentialId, folderPath: cloudFolderPath.default("") }),
        invalid: INVALID,
        failure: "The OneDrive folders could not be listed. The log of DBackup has the details.",
        handler: ({ ctx, body }) => askDrive("onedrive", ctx, body.credentialId, (login) => CLOUD_FOLDERS.onedrive(login, body.folderPath)),
    });
}
