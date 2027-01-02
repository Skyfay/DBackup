// @vitest-environment node
import { describe, expect, it } from "vitest";
import { refuseOtherAddress } from "@/lib/auth/main-address-guard";

/**
 * A sign-in through a provider and passkeys work only at BETTER_AUTH_URL. Started elsewhere, they are
 * refused before the browser leaves, and only an address of TRUSTED_ORIGINS learns the main one.
 */

const MAIN = "https://backup.example.com";
const TRUSTED = [MAIN, "https://10.0.0.5:3000", "http://backup.example.com"];

/** The body of the refusal of better-auth, null when the sign-in may start. */
function start(path: string, headers: Record<string, string>, main = MAIN) {
    const context = { baseURL: `${main}/api/auth`, isTrustedOrigin: (url: string) => TRUSTED.includes(url) };
    try {
        refuseOtherAddress({ path, request: new Request(`http://0.0.0.0:3000/api/auth${path}`, { headers }), context });
        return null;
    } catch (error) {
        return (error as { body: Record<string, unknown> }).body;
    }
}

const PASSKEY = "/passkey/generate-authenticate-options";
const NEW_PASSKEY = "/passkey/generate-register-options";

describe("the address a sign-in starts at", () => {
    it("lets a provider and passkeys start at the main address", () => {
        expect(start("/sign-in/sso", { origin: MAIN })).toBeNull();
        expect(start(PASSKEY, { referer: `${MAIN}/` })).toBeNull();
        expect(start(NEW_PASSKEY, { referer: `${MAIN}/dashboard/profile` })).toBeNull();
    });

    it("names the main address at another trusted one", () => {
        const refusal = { code: "OTHER_ADDRESS", mainAddress: MAIN };
        expect(start("/sign-in/sso", { origin: "https://10.0.0.5:3000" })).toMatchObject(refusal);
        // The browser sends no Origin with a GET of its own page.
        expect(start(PASSKEY, { referer: "https://10.0.0.5:3000/" })).toMatchObject(refusal);
        expect(start(NEW_PASSKEY, { referer: "https://10.0.0.5:3000/dashboard/profile" })).toMatchObject(refusal);
    });

    it("never tells the main address at one DBackup does not know", () => {
        for (const answer of [start("/sign-in/sso", { origin: "https://evil.example" }), start(PASSKEY, { referer: "https://evil.example/" })]) {
            expect(answer).toMatchObject({ code: "INVALID_ORIGIN" });
            expect(JSON.stringify(answer)).not.toContain("backup.example.com");
        }
    });

    it("refuses a provider over plain HTTP while the main address is HTTPS, whose cookies the browser drops", () => {
        expect(start("/sign-in/sso", { origin: "http://backup.example.com" })).toMatchObject({ code: "OTHER_ADDRESS" });
    });

    it("lets through what still ends at the main address", () => {
        // Another port shares the cookies and the passkeys of the host.
        expect(start("/sign-in/sso", { origin: `${MAIN}:8443` })).toBeNull();
        expect(start(PASSKEY, { referer: `${MAIN}:8443/` })).toBeNull();
        expect(start(PASSKEY, { referer: "https://eu.backup.example.com/" })).toBeNull();
        expect(start("/sign-in/sso", { origin: "https://backup.example.com" }, "http://backup.example.com")).toBeNull();
    });

    it("leaves every other endpoint and a request without an address alone", () => {
        expect(start("/sign-in/email", { origin: "https://10.0.0.5:3000" })).toBeNull();
        expect(start("/sign-in/sso", {})).toBeNull();
        expect(start("/sign-in/sso", { origin: "null" })).toBeNull();
    });
});
