/**
 * Why this page cannot use passkeys, or null when it can. Browsers hide WebAuthn on a page without
 * HTTPS that is not on localhost, which looks like a browser without it, so the address comes first.
 */
export function passkeyBlocker(): string | null {
    if (typeof window.PublicKeyCredential === "function") return null;
    if (!window.isSecureContext) return "Passkeys need HTTPS or localhost. Your browser blocks them at this address.";
    return "This browser does not support passkeys.";
}
