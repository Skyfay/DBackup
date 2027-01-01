// @vitest-environment node
/** The documents of the pages and their files, which the catch-all of the server answers. */
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOCUMENT_ANSWER_ID } from "@/lib/core/document-answer";
import { DASHBOARD_PATHS } from "@/lib/core/pages";
import { freshLimiters, startApp, type RunningApp } from "./server-app";

const mocks = vi.hoisted(() => ({ viewer: vi.fn(), login: vi.fn(), invitation: vi.fn(), shell: vi.fn(), name: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: {} }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/auth/access-control", async (actual) => ({ ...(await actual<object>()), getViewer: mocks.viewer }));
vi.mock("@/server/pages/login", () => ({ loginPage: mocks.login }));
vi.mock("@/server/pages/invitation", () => ({ invitationPage: mocks.invitation }));
vi.mock("@/server/pages/shell", () => ({ dashboardShell: mocks.shell }));
vi.mock("@/services/system/system-settings-service", async (actual) => ({ ...(await actual<object>()), getInstanceName: mocks.name }));

const SESSION = { cookie: "better-auth.session_token=abc.sig" };
const FILES = { "assets/main-1.js": "start()", "assets/main-1.js.gz": gzipSync("start()").toString("latin1"), "logo.svg": "<svg/>", "favicon.ico": "icon", ".vite/manifest.json": "{}" };
let app: RunningApp;

beforeEach(async () => {
    freshLimiters();
    vi.clearAllMocks();
    mocks.viewer.mockResolvedValue({ userId: "u1" });
    mocks.login.mockResolvedValue({ props: { model: { instanceName: "Home lab" }, next: null } });
    mocks.invitation.mockResolvedValue({ props: { look: { instanceName: "Home lab" } } });
    mocks.shell.mockResolvedValue({ instanceName: "Home lab" });
    mocks.name.mockResolvedValue("Home lab");
    app = await startApp(FILES);
});

afterEach(() => app.stop());

const titleOf = (body: string) => body.match(/<title>(.*)<\/title>/)?.[1];
const answerOf = (body: string) => JSON.parse(body.match(new RegExp(`<script type="application/json" id="${DOCUMENT_ANSWER_ID}">(.*)</script>`))?.[1] ?? "null");

describe("the document of a page", () => {
    it("names the page in its title, starts its files and brings what the first page shows", async () => {
        const answer = await app.send("/dashboard/jobs?open=1", { headers: SESSION });
        expect(answer.status).toBe(200);
        expect(answer.headers["content-type"]).toBe("text/html; charset=utf-8");
        expect(titleOf(answer.body)).toBe("Jobs | Home lab");
        expect(answer.body).toContain("<!-- the tags of /dashboard/jobs -->");
        expect(answerOf(answer.body)).toEqual({ name: "shell", answer: { props: { instanceName: "Home lab" } } });
    });

    it("is there for every page of the dashboard, the login page, an invitation and the API reference", async () => {
        for (const page of [...DASHBOARD_PATHS, "/", "/invite?token=t", "/docs/api"]) expect((await app.send(page, { headers: SESSION })).status, page).toBe(200);
        expect(mocks.invitation).toHaveBeenCalledWith({ token: "t" });
    });

    it("is kept by nobody, since it holds data of the viewer", async () => {
        for (const page of ["/", "/dashboard", "/nowhere"]) expect((await app.send(page, { headers: SESSION })).headers["cache-control"], page).toContain("no-store");
    });

    it("lets no text of the data become markup", async () => {
        const name = `</title></script><script>alert(1)</script><!--"&`;
        mocks.shell.mockResolvedValue({ instanceName: name });
        const { body } = await app.send("/dashboard", { headers: SESSION });
        expect(body).not.toContain("<script>alert");
        expect(body).not.toContain("<!--\"");
        expect(answerOf(body).answer.props.instanceName).toBe(name);
    });

    it("runs no script but the one of the theme, which the security headers name by its hash", async () => {
        vi.resetModules();
        vi.stubEnv("NODE_ENV", "production");
        const built = await startApp(FILES);
        const { body, headers } = await built.send("/");
        await built.stop();
        vi.unstubAllEnvs();
        const scripts = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, script]) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`);
        const allowed = String(headers["content-security-policy"]).match(/script-src ([^;]*)/)?.[1];
        expect(allowed).toBe(`'self' ${scripts.join(" ")}`);
        expect(scripts).toHaveLength(1);
    });

    it("leads someone without a valid session to the login page, and one signed in away from it", async () => {
        mocks.viewer.mockResolvedValue(null);
        const answer = await app.send("/dashboard/jobs?open=1", { headers: SESSION });
        expect(answer).toMatchObject({ status: 307, headers: { location: "/?next=%2Fdashboard%2Fjobs%3Fopen%3D1" } });
        mocks.login.mockResolvedValue({ goTo: "/dashboard/vault" });
        expect(await app.send("/", { headers: SESSION })).toMatchObject({ status: 307, headers: { location: "/dashboard/vault" } });
    });

    it("still opens when its data fails, with the status of a failure and nothing of the reason", async () => {
        mocks.shell.mockRejectedValue(new Error("secret path /data"));
        const answer = await app.send("/dashboard", { headers: SESSION });
        expect(answer.status).toBe(500);
        expect(titleOf(answer.body)).toBe("Overview | DBackup");
        expect(answer.body).not.toContain("secret");
        expect(answerOf(answer.body)).toBeNull();
    });
});

describe("an address without a page", () => {
    it("shows the page that says so, with the status 404", async () => {
        for (const address of ["/nowhere", "/dashboard/nowhere", "/dashboard/__proto__", "/constructor"]) {
            const answer = await app.send(address, { headers: SESSION });
            expect(answer.status, address).toBe(404);
            expect(titleOf(answer.body)).toBe("DBackup | Home lab");
        }
    });

    it("answers a path of the API and any change as JSON", async () => {
        for (const [target, method] of [["/api/nowhere", "GET"], ["/assets/gone.js", "GET"], ["/dashboard", "POST"], ["/", "PUT"]]) {
            const answer = await app.send(target, { method, headers: SESSION });
            expect(answer.status, target).toBe(404);
            expect(JSON.parse(answer.body).success).toBe(false);
        }
    });

    it("of an older version leads to the new one, with what it asked for", async () => {
        expect(await app.send("/dashboard/storage?job=1", { headers: SESSION })).toMatchObject({ status: 308, headers: { location: "/dashboard/backups?job=1" } });
        expect(await app.send("/dashboard/sources", { headers: SESSION })).toMatchObject({ status: 308, headers: { location: "/dashboard/connections?tab=databases" } });
        expect(await app.send("/dashboard/recently-deleted", { headers: SESSION })).toMatchObject({ status: 307, headers: { location: "/dashboard/settings?part=recently-deleted" } });
    });

    it("with a slash at its end leads to the one without, never to another host", async () => {
        expect(await app.send("/dashboard/jobs/?open=1", { headers: SESSION })).toMatchObject({ status: 308, headers: { location: "/dashboard/jobs?open=1" } });
        for (const address of ["//evil.example/", "/\\evil.example/", "/%2F/evil.example/", "http://evil.example/nowhere/"]) {
            const { headers } = await app.send(address, { headers: SESSION });
            expect(new URL(headers.location ?? "/", "http://dbackup.test").host, address).toBe("dbackup.test");
        }
    });
});

describe("the files of the pages", () => {
    it("are kept for good when their name changes with them, the others are asked for again", async () => {
        const built = await app.send("/assets/main-1.js");
        expect(built).toMatchObject({ status: 200, body: "start()", headers: { "cache-control": "public, max-age=31536000, immutable" } });
        expect(built.headers["content-type"]).toContain("javascript");
        expect(await app.send("/logo.svg")).toMatchObject({ status: 200, body: "<svg/>", headers: { "cache-control": "public, max-age=0", "content-type": "image/svg+xml" } });
    });

    it("arrive compressed when the browser takes them so", async () => {
        const { headers } = await app.send("/assets/main-1.js", { headers: { "accept-encoding": "gzip" } });
        expect(headers).toMatchObject({ "content-encoding": "gzip" });
        expect(headers.vary).toMatch(/accept-encoding/i);
    });

    it("end at their folder, and no hidden file is one of them", async () => {
        for (const address of ["/.vite/manifest.json", "/assets/../../../../etc/passwd", "/assets/%2e%2e/%2e%2e/package.json", "/..%2fpackage.json", "/package.json", "/prisma/dev.db", "/.env", "/assets/main-1.js.gz"]) {
            expect((await app.send(address)).status, address).toBe(404);
        }
    });
});
