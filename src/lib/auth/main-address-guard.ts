import { APIError } from "better-auth/api";

/**
 * A sign-in through a provider and passkeys work only at the address of `BETTER_AUTH_URL`: the
 * provider sends the browser back there, where the cookie of the started sign-in is missing, and a
 * passkey belongs to the host name of that address. Started at another address of
 * `TRUSTED_ORIGINS`, the first failed after the provider and the second in the browser, each with an
 * error that did not name the address. So better-auth refuses both before they start.
 *
 * Only an address of `TRUSTED_ORIGINS` is told the main one. Anywhere else the answer is the
 * `INVALID_ORIGIN` of better-auth without any address, so the login page does not tell it to someone
 * who found DBackup at an address it does not know.
 */

/** The code of the refusal, which carries the main address as `mainAddress`. */
export const OTHER_ADDRESS = "OTHER_ADDRESS";

const SSO_START = "/sign-in/sso";
const PASSKEY_STARTS = new Set(["/passkey/generate-authenticate-options", "/passkey/generate-register-options"]);

interface AddressHookContext {
    path: string;
    request?: Request;
    context: { baseURL: string; isTrustedOrigin: (url: string) => boolean };
}

/** The address the browser has open. With a GET of its own page it sends only the `Referer`, no `Origin`. */
function openedAt(headers: Headers): URL | null {
    for (const value of [headers.get("origin"), headers.get("referer")]) {
        if (value && URL.canParse(value)) return new URL(value);
    }
    return null;
}

/** Whether a sign-in started at `opened` cannot end at `main`. */
function endsElsewhere(path: string, opened: URL, main: URL): boolean {
    // A passkey also counts on a subdomain of its host name.
    if (PASSKEY_STARTS.has(path)) return opened.hostname !== main.hostname && !opened.hostname.endsWith(`.${main.hostname}`);
    // Cookies know no port, but one that is Secure is never kept over plain HTTP.
    return opened.hostname !== main.hostname || (main.protocol === "https:" && opened.protocol === "http:");
}

/** Runs before every endpoint of better-auth and refuses the start of a sign-in that cannot end. */
export function refuseOtherAddress(ctx: AddressHookContext): void {
    if (!ctx.request || (ctx.path !== SSO_START && !PASSKEY_STARTS.has(ctx.path))) return;
    const opened = openedAt(ctx.request.headers);
    const main = new URL(ctx.context.baseURL);
    if (!opened || !endsElsewhere(ctx.path, opened, main)) return;
    if (!ctx.context.isTrustedOrigin(opened.origin)) throw new APIError("FORBIDDEN", { code: "INVALID_ORIGIN", message: "Invalid origin" });
    throw new APIError("FORBIDDEN", {
        code: OTHER_ADDRESS,
        message: `Signing in through a provider and passkeys work only at ${main.origin}.`,
        mainAddress: main.origin,
    });
}
