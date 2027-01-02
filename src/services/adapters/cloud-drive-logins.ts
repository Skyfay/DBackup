/**
 * How each cloud drive is authorized: the consent page a person is sent to, the refresh token their
 * code is exchanged for, and whether a stored token still works. Who may start an authorization and
 * bring it back is in `src/lib/server/oauth-callback.ts`, which the routes ask first.
 */

import { Dropbox, DropboxAuth } from "dropbox";
import { google } from "googleapis";

import type { OAuthProvider } from "@/lib/auth/oauth-state";
import type { OAuthData } from "@/lib/core/credentials";

/** The provider answered a code or a token with a refusal. What it said goes to the log alone. */
export class CloudDriveRefusal extends Error {
    constructor(public readonly status: number, public readonly answer: string) {
        super(`The provider answered ${status}`);
    }
}

interface CloudDriveLogin {
    /** What the saved login still lacks before it can be authorized, null when it is complete. */
    incomplete: (login: OAuthData) => string | null;
    /** The consent page, which sends the person back to `redirectUri` with a code and the `state`. */
    consentUrl: (login: OAuthData, redirectUri: string, state: string) => Promise<string>;
    /** The refresh token of a code, null when the provider gave none. Throws `CloudDriveRefusal`. */
    exchange: (login: OAuthData, code: string, redirectUri: string) => Promise<string | null>;
    /** Asks the provider with the stored token, and throws when it does not take it. */
    check: (login: OAuthData, redirectUri: string) => Promise<void>;
    /** Whether an error of `check` says that the authorization ran out, so it has to be made again. */
    isExpired: (detail: string) => boolean;
}

const MICROSOFT = "https://login.microsoftonline.com/common/oauth2/v2.0";

/** Sends a form to a token address and reads the answer, or throws the refusal of the provider. */
async function askForToken(url: string, form: Record<string, string>): Promise<{ access_token?: string; refresh_token?: string }> {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });
    if (!response.ok) throw new CloudDriveRefusal(response.status, await response.text());
    return response.json();
}

/** A token to ask Microsoft with, for the stored refresh token. Throws `CloudDriveRefusal` when it is not taken anymore. */
export async function refreshMicrosoftToken({ clientId, clientSecret, refreshToken }: OAuthData): Promise<string> {
    const { access_token } = await askForToken(`${MICROSOFT}/token`, {
        client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken ?? "", grant_type: "refresh_token", scope: "Files.ReadWrite.All offline_access",
    });
    return access_token ?? "";
}

export const CLOUD_DRIVE_LOGINS: Record<OAuthProvider, CloudDriveLogin> = {
    dropbox: {
        incomplete: (login) => login.clientId && login.clientSecret ? null : "App Key and App Secret are required",
        consentUrl: async ({ clientId, clientSecret }, redirectUri, state) => String(await new DropboxAuth({ clientId, clientSecret, fetch })
            // Offline access brings the refresh token. The scopes are the ones set in the app at Dropbox.
            .getAuthenticationUrl(redirectUri, state, "code", "offline", undefined, "none", false)),
        // A direct call, the SDK has issues with the exchange in server environments.
        exchange: async ({ clientId, clientSecret }, code, redirectUri) => (await askForToken("https://api.dropboxapi.com/oauth2/token", {
            code, grant_type: "authorization_code", client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri,
        })).refresh_token ?? null,
        check: async ({ clientId, clientSecret, refreshToken }) => {
            await new Dropbox({ clientId, clientSecret, refreshToken }).usersGetCurrentAccount();
        },
        isExpired: (detail) => ["invalid_access_token", "expired_access_token", "invalid_grant"].some((word) => detail.includes(word)),
    },
    "google-drive": {
        incomplete: (login) => login.clientId && login.clientSecret ? null : "Client ID and Client Secret are required",
        consentUrl: async ({ clientId, clientSecret }, redirectUri, state) => new google.auth.OAuth2(clientId, clientSecret, redirectUri).generateAuthUrl({
            access_type: "offline",
            // Create and read the own files, and browse the folders that are there.
            scope: ["https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/drive.readonly"],
            // Asks every time, since Google gives a refresh token only with a consent.
            prompt: "consent",
            state,
        }),
        exchange: async ({ clientId, clientSecret }, code, redirectUri) => (await new google.auth.OAuth2(clientId, clientSecret, redirectUri).getToken(code)).tokens.refresh_token ?? null,
        check: async ({ clientId, clientSecret, refreshToken }, redirectUri) => {
            const client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
            client.setCredentials({ refresh_token: refreshToken });
            await client.getAccessToken();
        },
        isExpired: (detail) => detail.includes("invalid_grant") || detail.includes("Token has been expired"),
    },
    onedrive: {
        incomplete: (login) => login.clientId ? null : "Client ID is required",
        consentUrl: async ({ clientId }, redirectUri, state) => `${MICROSOFT}/authorize?${new URLSearchParams({
            client_id: clientId,
            response_type: "code",
            redirect_uri: redirectUri,
            scope: "Files.ReadWrite.All offline_access User.Read",
            response_mode: "query",
            // Asks every time, so it always brings a refresh token.
            prompt: "consent",
            state,
        })}`,
        exchange: async ({ clientId, clientSecret }, code, redirectUri) => (await askForToken(`${MICROSOFT}/token`, {
            code, grant_type: "authorization_code", client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, scope: "Files.ReadWrite.All offline_access User.Read",
        })).refresh_token ?? null,
        check: async (login) => {
            await refreshMicrosoftToken(login);
        },
        isExpired: (detail) => /"error"\s*:\s*"(invalid_grant|interaction_required)"/.test(detail),
    },
};
