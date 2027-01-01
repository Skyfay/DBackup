import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { tenantOf, type AuthContext } from "@/lib/auth/access-control";
import { createOAuthState, type OAuthProvider } from "@/lib/auth/oauth-state";
import { PERMISSIONS } from "@/lib/auth/permissions";
import type { OAuthData } from "@/lib/core/credentials";
import { OAUTH_CALLBACK_FAILED, OAUTH_PROVIDER_NAMES, oauthReturnUrl, type OAuthErrorCode } from "@/lib/core/oauth-result";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { configBackupTargetResponse } from "@/lib/server/config-backup-target-guard";
import { oauthCallbackCaller, oauthStartRefusal, saveRefreshToken, TOKEN_CHECK_FAILED } from "@/lib/server/oauth-callback";
import { CLOUD_DRIVE_LOGINS, CloudDriveRefusal } from "@/services/adapters/cloud-drive-logins";
import { logProbe, type ProbeTarget } from "@/services/adapters/probe-audit";
import { credentialName } from "@/services/auth/credential-audit";
import { getDecryptedCredentialData } from "@/services/auth/credential-service";
import { apiRoute, refuse } from "../api-route";

const log = logger.child({ route: "cloud-drives" });

const LoginSchema = z.object({ credentialId: z.string().min(1) });
const NO_LOGIN = "Missing credentialId";
const START_FAILED = "The authorization link could not be made. The log of DBackup has the details.";
const BY_STATE = "oauthCallbackCaller takes only the person and the tenant the state was made for";

const CallbackQuery = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional(), error_description: z.string().optional() });

const loginOf = async (credentialId: string) => (await getDecryptedCredentialData(credentialId, "OAUTH")) as OAuthData;

/** The address DBackup is reached at, which the provider sends the person back to. */
const originOf = (request: Request) => process.env.BETTER_AUTH_URL || new URL(request.url).origin;
const redirectUriOf = (provider: OAuthProvider, request: Request) => `${originOf(request)}/api/adapters/${provider}/callback`;

/**
 * The consent page of the provider. An authorization is tied to the saved login and not to a
 * connection: the callback writes the refresh token into it, so every destination that signs in with
 * it becomes authorized at once. The callback does it for the same person in the same tenant only.
 */
async function startAuthorization(provider: OAuthProvider, ctx: AuthContext, credentialId: string, request: Request): Promise<Response> {
    // An authorization is brought back by a signed-in person only, so a key never starts one.
    const keyRefused = oauthStartRefusal(ctx);
    if (keyRefused) return keyRefused;
    const tenantId = tenantOf(ctx);
    // The login of the destination of the configuration backup is authorized only by a platform admin.
    const locked = await configBackupTargetResponse(ctx, { credentialIds: [credentialId] });
    if (locked) return locked;

    const login = await loginOf(credentialId);
    const incomplete = CLOUD_DRIVE_LOGINS[provider].incomplete(login);
    if (incomplete) return refuse(400, incomplete);
    // The callback finds the login by this state, bound to who asked and where, see oauth-state.ts.
    const state = createOAuthState({ provider, userId: ctx.userId, tenantId, credentialId });
    const authUrl = await CLOUD_DRIVE_LOGINS[provider].consentUrl(login, redirectUriOf(provider, request), state);
    log.info("Made an authorization link", { provider, credentialId });
    return Response.json({ success: true, data: { authUrl } });
}

/**
 * Brings the code of the consent page back. `state` is the one `startAuthorization` made, bound to
 * the person, the tenant and the saved login. Leads back to the destinations with a fixed code of how
 * it went, see `oauthReturnUrl`, whose sentence the page knows, never one from the address.
 */
async function finishAuthorization(provider: OAuthProvider, query: z.output<typeof CallbackQuery>, request: Request): Promise<Response> {
    const back = (code: OAuthErrorCode | null) => new Response(null, { status: 307, headers: { Location: String(oauthReturnUrl(originOf(request), provider, code)) } });
    if (query.error) {
        // The description comes in the query, which anyone can write into a link, so it goes to the log only.
        log.warn("An authorization was denied", { provider, error: query.error, errorDescription: query.error_description });
        return back("denied");
    }
    if (!query.code || !query.state) {
        log.warn("An authorization came back without a code or a state", { provider });
        return back("missing_code");
    }

    // Who brings the code back, and the login the authorization was started for.
    const caller = await oauthCallbackCaller(provider, query.state);
    if (!caller.ok) {
        log.warn("Refused an authorization", { provider, reason: caller.message });
        return back(caller.code);
    }
    const { ctx, credentialId } = caller;
    try {
        const login = await loginOf(credentialId);
        const refreshToken = await CLOUD_DRIVE_LOGINS[provider].exchange(login, query.code, redirectUriOf(provider, request));
        if (!refreshToken) {
            log.warn("The provider gave no refresh token", { provider, credentialId });
            return back("no_refresh_token");
        }
        await saveRefreshToken(ctx, credentialId, login, refreshToken);
        log.info("An authorization was completed", { provider, credentialId });
        return back(null);
    } catch (error: unknown) {
        if (error instanceof CloudDriveRefusal) {
            log.error("The provider refused the code of an authorization", { provider, status: error.status, body: error.answer });
            return back("token_exchange");
        }
        log.error("An authorization failed", { provider, credentialId }, wrapError(error));
        return back("failed");
    }
}

/** Whether the provider still takes the stored refresh token. The answer is 200 either way, with `valid`. */
async function checkAuthorization(provider: OAuthProvider, ctx: AuthContext, credentialId: string, request: Request): Promise<Response> {
    // A saved login belongs to one tenant, and All tenants would check the login of any of them.
    tenantOf(ctx);
    // Set once the provider is asked, so a failure before writes no entry.
    let asked: ProbeTarget | null = null;
    try {
        const login = await loginOf(credentialId);
        if (!login.clientId || !login.clientSecret || !login.refreshToken) return Response.json({ valid: false, message: "Incomplete credentials" });
        asked = { adapterId: provider, record: { id: credentialId, name: await credentialName(credentialId) } };
        await CLOUD_DRIVE_LOGINS[provider].check(login, redirectUriOf(provider, request));
    } catch (error: unknown) {
        if (asked) await logProbe(ctx, "token_check", asked, false);
        const detail = error instanceof CloudDriveRefusal ? error.answer : error instanceof Error ? error.message : String(error);
        const expired = CLOUD_DRIVE_LOGINS[provider].isExpired(detail);
        log.warn("The check of an authorization failed", { provider, expired, ...(error instanceof CloudDriveRefusal ? { status: error.status, body: error.answer } : {}) }, wrapError(error));
        return Response.json({ valid: false, message: expired ? `Authorization expired. Please re-authorize with ${CONSENT_NAMES[provider]}.` : TOKEN_CHECK_FAILED });
    }
    await logProbe(ctx, "token_check", asked, true);
    return Response.json({ valid: true });
}

/** Who a person signs in with, which is not always the name of the drive. */
const CONSENT_NAMES: Record<OAuthProvider, string> = { dropbox: OAUTH_PROVIDER_NAMES.dropbox, "google-drive": "Google", onedrive: "Microsoft" };

/** The authorization of the cloud drives, three routes each, whose addresses are registered at the providers. */
export function cloudDriveRoutes(app: FastifyInstance): void {
    /** Dropbox: the consent page for a saved login, `{ "credentialId": "..." }`. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/dropbox/auth",
        requires: PERMISSIONS.CREDENTIALS.WRITE,
        body: LoginSchema,
        invalid: NO_LOGIN,
        failure: START_FAILED,
        handler: ({ ctx, body, request }) => startAuthorization("dropbox", ctx, body.credentialId, request),
    });

    /** Dropbox: takes the code of the consent page and leads back to the connections. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/dropbox/callback",
        open: BY_STATE,
        query: CallbackQuery,
        failure: OAUTH_CALLBACK_FAILED,
        handler: ({ query, request }) => finishAuthorization("dropbox", query, request),
    });

    /** Dropbox: whether the stored authorization of a saved login still works, `valid` with a `message` when it does not. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/dropbox/validate-token",
        requires: PERMISSIONS.CREDENTIALS.READ,
        body: LoginSchema,
        invalid: NO_LOGIN,
        failure: TOKEN_CHECK_FAILED,
        handler: ({ ctx, body, request }) => checkAuthorization("dropbox", ctx, body.credentialId, request),
    });

    /** Google Drive: the consent page for a saved login, `{ "credentialId": "..." }`. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/google-drive/auth",
        requires: PERMISSIONS.CREDENTIALS.WRITE,
        body: LoginSchema,
        invalid: NO_LOGIN,
        failure: START_FAILED,
        handler: ({ ctx, body, request }) => startAuthorization("google-drive", ctx, body.credentialId, request),
    });

    /** Google Drive: takes the code of the consent page and leads back to the connections. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/google-drive/callback",
        open: BY_STATE,
        query: CallbackQuery,
        failure: OAUTH_CALLBACK_FAILED,
        handler: ({ query, request }) => finishAuthorization("google-drive", query, request),
    });

    /** Google Drive: whether the stored authorization of a saved login still works, `valid` with a `message` when it does not. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/google-drive/validate-token",
        requires: PERMISSIONS.CREDENTIALS.READ,
        body: LoginSchema,
        invalid: NO_LOGIN,
        failure: TOKEN_CHECK_FAILED,
        handler: ({ ctx, body, request }) => checkAuthorization("google-drive", ctx, body.credentialId, request),
    });

    /** OneDrive: the consent page for a saved login, `{ "credentialId": "..." }`. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/onedrive/auth",
        requires: PERMISSIONS.CREDENTIALS.WRITE,
        body: LoginSchema,
        invalid: NO_LOGIN,
        failure: START_FAILED,
        handler: ({ ctx, body, request }) => startAuthorization("onedrive", ctx, body.credentialId, request),
    });

    /** OneDrive: takes the code of the consent page and leads back to the connections. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/onedrive/callback",
        open: BY_STATE,
        query: CallbackQuery,
        failure: OAUTH_CALLBACK_FAILED,
        handler: ({ query, request }) => finishAuthorization("onedrive", query, request),
    });

    /** OneDrive: whether the stored authorization of a saved login still works, `valid` with a `message` when it does not. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/onedrive/validate-token",
        requires: PERMISSIONS.CREDENTIALS.READ,
        body: LoginSchema,
        invalid: NO_LOGIN,
        failure: TOKEN_CHECK_FAILED,
        handler: ({ ctx, body, request }) => checkAuthorization("onedrive", ctx, body.credentialId, request),
    });
}
