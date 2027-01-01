// @vitest-environment node
/**
 * What every request passes before a route or a page answers it: the rate limits, the cross-site
 * check, the redirect without a session and the security headers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ADDRESS_HEADER } from "@/lib/core/client-address";
import { freshLimiters, startApp, type RunningApp } from "./server-app";

const authHandler = vi.hoisted(() => vi.fn(async (_request: Request) => Response.json({ from: "auth" })));
vi.mock("@/lib/auth", () => ({ auth: { handler: authHandler } }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/auth/access-control", async (actual) => ({ ...(await actual<object>()), getViewer: async () => ({ userId: "u1" }) }));
vi.mock("@/server/pages/login", () => ({ loginPage: async () => ({ props: { model: { instanceName: null }, next: null } }) }));
vi.mock("@/server/pages/invitation", () => ({ invitationPage: async () => ({ props: { look: { instanceName: null } } }) }));
vi.mock("@/server/pages/shell", () => ({ dashboardShell: async () => ({ instanceName: null }) }));

const SESSION = "better-auth.session_token=abc.sig";
let app: RunningApp;

beforeEach(async () => {
    freshLimiters();
    vi.stubEnv("DBACKUP_CUSTOM_SERVER", "1");
    authHandler.mockClear();
    app = await startApp();
});

afterEach(async () => {
    await app.stop();
    vi.unstubAllEnvs();
});

const signIn = (address = "198.51.100.7", target = "/api/auth/sign-in/email") =>
    app.send(target, { method: "POST", headers: { [CLIENT_ADDRESS_HEADER]: address, "content-type": "application/json" }, body: "{}" });

async function statuses(count: number, send: (attempt: number) => Promise<{ status: number }>): Promise<number[]> {
    const found: number[] = [];
    for (let attempt = 1; attempt <= count; attempt++) found.push((await send(attempt)).status);
    return found;
}

describe("the rate limits", () => {
    it("stop the sixth sign-in of an address, and only of that one", async () => {
        expect(await statuses(6, () => signIn())).toEqual([200, 200, 200, 200, 200, 429]);
        expect(authHandler).toHaveBeenCalledTimes(5);
        expect((await signIn("203.0.113.9")).status).toBe(200);
    });

    it("count a sign-in under any spelling of its address", async () => {
        const spellings = ["/api/auth/sign%2Din/email", "//api/auth/sign-in/email", "/api/x/../auth/sign-in/email", "/assets/%2e%2e/api/auth/sign-in/email", "http://elsewhere/api/auth/sign-in/email"];
        for (const spelling of spellings) await signIn(undefined, spelling);
        expect((await signIn()).status).toBe(429);
    });

    it("count the actions of an invitation, which need no session, and no other action of the pages", async () => {
        const post = (action: string) => app.send(`/api/app/${action}`, { method: "POST", headers: { [CLIENT_ADDRESS_HEADER]: "198.51.100.7" }, body: "x" });
        expect(await statuses(120, () => post("templates/getNamingTemplates"))).not.toContain(429);
        expect(await statuses(5, () => post("tenant/invitation/acceptInvitationWithNewAccount"))).not.toContain(429);
        expect((await post("tenant/invitation/acceptInvitation")).status).toBe(429);
        expect((await app.send("/invite", { headers: { [CLIENT_ADDRESS_HEADER]: "198.51.100.7" } })).status).toBe(200);
    });

    it("count changes apart from reads, and no page or static file", async () => {
        const headers = { [CLIENT_ADDRESS_HEADER]: "198.51.100.7" };
        expect((await statuses(21, () => app.send("/api/probe", { method: "POST", headers })))[20]).toBe(429);
        expect((await app.send("/api/probe", { headers })).status).toBe(404);
        expect(await statuses(101, () => app.send("/assets/a.js", { headers }))).not.toContain(429);
        expect(await statuses(101, () => app.send("/", { headers }))).not.toContain(429);
        expect((await statuses(100, () => app.send("/api/probe", { headers })))[99]).toBe(429);
    });

    it.each([[2, 3], [8, 9]])("follow the limit of %i saved in the settings, from another copy of the module", async (points, attempts) => {
        vi.resetModules();
        const { applyRateLimitConfig, RATE_LIMIT_DEFAULTS } = await import("@/lib/rate-limit");
        applyRateLimitConfig({ auth: { points, duration: 60 }, api: { ...RATE_LIMIT_DEFAULTS.api }, mutation: { ...RATE_LIMIT_DEFAULTS.mutation } });
        const found = await statuses(attempts, () => signIn());
        expect(found.slice(0, points)).not.toContain(429);
        expect(found[points]).toBe(429);
    });
});

describe("the header of the address a client sends itself", () => {
    it("picks no bucket and reaches nobody while no server in front set it", async () => {
        vi.stubEnv("DBACKUP_CUSTOM_SERVER", "");
        expect((await statuses(6, (attempt) => signIn(`198.51.100.${attempt}`)))[5]).toBe(429);
        expect(authHandler.mock.calls[0][0].headers.has(CLIENT_ADDRESS_HEADER)).toBe(false);
    });

    it("is passed on once the server in front set it", async () => {
        await signIn("203.0.113.9");
        expect(authHandler.mock.calls[0][0].headers.get(CLIENT_ADDRESS_HEADER)).toBe("203.0.113.9");
    });
});

describe("a change from another site", () => {
    it("is answered with 403 and never arrives, while the same one from DBackup does", async () => {
        const post = (headers: Record<string, string>) => app.send("/api/probe/run", { method: "POST", headers: { cookie: SESSION, ...headers } });
        const refused = await post({ "sec-fetch-site": "cross-site", origin: "https://evil.example" });
        expect(refused.status).toBe(403);
        expect(JSON.parse(refused.body)).toEqual({ success: false, error: "Cross-site request refused", message: "Cross-site request refused" });
        // No route is there, which only a request that passed finds out.
        expect((await post({ "sec-fetch-site": "same-origin" })).status).toBe(404);
    });
});

describe("a page of the dashboard opened without signing in", () => {
    it("leads to the login page, and back to the page once signed in", async () => {
        const answer = await app.send("/dashboard/jobs?open=job-1");
        expect(answer.status).toBe(307);
        const location = new URL(answer.headers.location ?? "", "http://localhost");
        expect(location.pathname).toBe("/");
        expect(location.searchParams.get("next")).toBe("/dashboard/jobs?open=job-1");
    });

    it("leads from the bare Overview to the plain login page", async () => {
        expect((await app.send("/dashboard")).headers.location).toBe("/");
    });

    it("lets a request with a session through", async () => {
        for (const cookie of [SESSION, "__Secure-better-auth.session_token=abc"]) expect((await app.send("/dashboard/jobs", { headers: { cookie } })).status).toBe(200);
    });
});

describe("the security headers", () => {
    it("are on a document, on the answers of a route and of a refusal, not on static files", async () => {
        vi.stubEnv("DBACKUP_CUSTOM_SERVER", "");
        const answers = [await app.send("/"), await app.send("/api/health"), await app.send("/dashboard")];
        for (const { headers } of answers) {
            expect(headers["x-frame-options"]).toBe("DENY");
            expect(headers["x-content-type-options"]).toBe("nosniff");
            expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
            expect(headers["content-security-policy"]).toContain("default-src 'self'");
            expect(headers["permissions-policy"]).toContain("camera=()");
            expect(headers["strict-transport-security"]).toBeUndefined();
        }
        expect((await app.send("/assets/a.js")).headers["x-frame-options"]).toBeUndefined();
    });

    it("keep to HTTPS where the request came over it", async () => {
        expect((await app.send("/", { headers: { "x-forwarded-proto": "https" } })).headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
    });
});
