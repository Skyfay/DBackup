import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { auth } from "@/lib/auth";
import { CONNECT_CALLBACK_PATH, CONNECT_NONCE_COOKIE, connectStartedHere } from "@/lib/auth/sso-connect-nonce";
import { decryptSealed } from "@/lib/crypto";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { apiRoute } from "../api-route";

const log = logger.child({ route: "sso-returns" });

/** The codes the login page knows, by the error better-auth names. */
const ERROR_CODES: Record<string, string> = {
    "signup disabled": "sso_signup_disabled",
    signup_disabled: "sso_signup_disabled",
    user_not_found: "sso_user_not_found",
    access_denied: "sso_access_denied",
    // better-auth links an account by its email only when the provider marks the email as
    // verified. A link DBackup refuses itself goes to the login page directly, see sso-hooks.ts.
    "account not linked": "sso_email_unconfirmed",
    account_not_linked: "sso_email_unconfirmed",
    // The time ran out, or another browser came back from the provider.
    state_mismatch: "state_mismatch",
    // A provider of a tenant refused an email of another domain, see sso-guard.ts.
    "tenant sign-in refused": "sso_tenant_refused",
    // A provider of the platform refused a new account of a domain a tenant claims, see sso-guard.ts.
    "sign in through your tenant": "sso_tenant_domain",
};

/**
 * A redirect to a page of DBackup by its path alone. The URL of the request names the address the
 * server listens on, like 0.0.0.0:3000, not the one the browser used.
 */
const redirectTo = (path: string, headers: Record<string, string> = {}) => new Response(null, { status: 307, headers: { ...headers, Location: path } });

/** The value of one cookie of a request. */
function cookieOf(request: Request, name: string): string | undefined {
    const pair = request.headers.get("cookie")?.split(/;\s*/).find((one) => one.startsWith(`${name}=`));
    return pair?.slice(name.length + 1);
}

/** Who a connect was started for, as the token minted before the redirect says. */
function expectedOf(token: string | undefined): { userId: string; expiresAt: number; nonceHash?: unknown } | null {
    if (!token) return null;
    try {
        const parsed = JSON.parse(decryptSealed(decodeURIComponent(token)));
        return typeof parsed?.userId === "string" && typeof parsed?.expiresAt === "number" ? parsed : null;
    } catch (error: unknown) {
        log.warn("Failed to decode SSO connect token", {}, wrapError(error));
        return null;
    }
}

/** Where a sign-in provider leads back to, beside the endpoints of better-auth. */
export function ssoReturnRoutes(app: FastifyInstance): void {
    /**
     * Takes the errors of a sign-in through a provider and leads to the login page with one of the fixed
     * codes it knows. With `next=profile`, set by Link under Profile, the code goes to the profile
     * instead, see `sign-in-providers.tsx`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/auth/error/error",
        open: "better-auth leads here before anyone is signed in, and it reads and changes nothing",
        query: z.object({ error: z.string().optional(), next: z.string().optional() }),
        failure: "The sign-in failed",
        handler: async ({ query }) => {
            const key = query.error?.toLowerCase() ?? "";
            const code = Object.hasOwn(ERROR_CODES, key) ? ERROR_CODES[key] : "sso_error";
            return redirectTo(query.next === "profile"
                ? `/dashboard/profile?${new URLSearchParams({ part: "security", linkError: code })}`
                : `/?${new URLSearchParams({ error: code })}`);
        },
    });

    /**
     * Where the connect of another sign-in provider comes back to, see `initiateSsoConnect`.
     *
     * better-auth's SSO sign-in resolves/creates the user purely from the IdP's
     * returned email, with no awareness of any pre-existing session - so if the
     * IdP happens to authenticate a DIFFERENT email that already has its own
     * DBackup account, the browser session would silently switch to that other
     * user instead of failing. This route compares the resulting session against
     * the token minted right before the redirect and, when the token names another
     * account than the one signed in now, signs that session back out instead of
     * letting it stand. It signs out only in the browser that started the flow,
     * which holds the cookie whose hash the token names, and only while the token
     * is not expired. A link someone else sent, also one with a real token of the
     * sender, arrives without that cookie and signs nobody out, so the address
     * cannot end the session of whoever opens it. The token is opened with
     * `decryptSealed`, so plain JSON in its place counts as no token at all rather
     * than as one DBackup minted.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/auth/sso-link-callback",
        open: "compares the session with the token minted before the redirect",
        query: z.object({ t: z.string().optional() }),
        failure: "The provider could not be connected",
        handler: async ({ query, request }) => {
            const expected = expectedOf(query.t);
            const live = !!expected && Date.now() <= expected.expiresAt;
            const startedHere = live && connectStartedHere(expected.nonceHash, cookieOf(request, CONNECT_NONCE_COOKIE));
            // Clears the cookie of a connect that ended in the browser that started it. Another flow of the browser keeps its own.
            const spent: Record<string, string> = startedHere ? { "Set-Cookie": `${CONNECT_NONCE_COOKIE}=; Path=${CONNECT_CALLBACK_PATH}; Max-Age=0` } : {};

            const session = await auth.api.getSession({ headers: request.headers });
            // The link itself went into the audit log when better-auth made it, see `recordSsoLink`, also
            // for a link that started on another page than the profile.
            if (live && session?.user.id === expected.userId) return redirectTo("/dashboard/profile?part=security&connected=1", spent);

            if (startedHere && session?.user) {
                // The IdP resolved a different identity than the one that started this
                // flow, so the browser does not stay signed in as that other account.
                await auth.api.signOut({ headers: request.headers }).catch((error: unknown) => {
                    log.error("Failed to sign out mismatched SSO connect session", {}, wrapError(error));
                });
            }
            return redirectTo("/?error=sso_link_mismatch", spent);
        },
    });
}
