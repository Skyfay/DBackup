// @vitest-environment node
/**
 * Routes that once checked `isPlatformAdmin` by hand go through `hasPermissionWithContext`, so a
 * platform admin in All tenants holds there what that view allows and nothing beside it, like
 * everywhere else.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "@/lib/auth/permissions";

type Ctx = { userId: string; tenantId: string | null; allTenants: boolean; isPlatformAdmin: boolean; permissions: string[]; authMethod: "session" };

const mocks = vi.hoisted(() => ({
    ctx: null as null | Ctx,
    history: vi.fn(),
    credential: vi.fn(),
}));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/auth", () => ({ auth: { api: {} } }));
vi.mock("@/lib/auth/access-control", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth/access-control")>()),
    getAuthContext: async () => mocks.ctx,
}));
vi.mock("@/services/system/db-version-service", () => ({ listVersionHistory: (...args: unknown[]) => mocks.history(...args) }));
vi.mock("@/services/auth/credential-service", () => ({ getDecryptedCredentialData: (...args: unknown[]) => mocks.credential(...args) }));
vi.mock("@googleapis/drive", () => ({ auth: {}, drive: () => ({}) }));
vi.mock("dropbox", () => ({ Dropbox: class {} }));
vi.mock("@/lib/logging/logger", () => ({
    logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));

const { cloudDriveRoutes } = await import("@/server/routes/cloud-drives");
const { connectionReadRoutes } = await import("@/server/routes/connection-reads");
const { routeHandler } = await import("../server/serve-routes");
const versionHistory = { GET: routeHandler(connectionReadRoutes, "GET", "/api/adapters/:id/version-history") };
const dropbox = { POST: routeHandler(cloudDriveRoutes, "POST", "/api/adapters/dropbox/validate-token") };
const onedrive = { POST: routeHandler(cloudDriveRoutes, "POST", "/api/adapters/onedrive/validate-token") };
const googleDrive = { POST: routeHandler(cloudDriveRoutes, "POST", "/api/adapters/google-drive/validate-token") };

const validate = (post: (req: Request) => Promise<Response>) => post(new Request("http://localhost/api", { method: "POST", body: JSON.stringify({ credentialId: "login-1" }) }));

const cases = [
    {
        name: "version-history",
        permission: PERMISSIONS.SOURCES.VIEW,
        readsAllTenants: true,
        send: () => versionHistory.GET(new Request("http://localhost/api/adapters/db-1/version-history"), { params: Promise.resolve({ id: "db-1" }) }),
    },
    { name: "dropbox/validate-token", permission: PERMISSIONS.CREDENTIALS.READ, readsAllTenants: false, send: () => validate(dropbox.POST) },
    { name: "onedrive/validate-token", permission: PERMISSIONS.CREDENTIALS.READ, readsAllTenants: false, send: () => validate(onedrive.POST) },
    { name: "google-drive/validate-token", permission: PERMISSIONS.CREDENTIALS.READ, readsAllTenants: false, send: () => validate(googleDrive.POST) },
] as const;

const admin = (allTenants: boolean, ...permissions: string[]): Ctx => ({ userId: "root", tenantId: allTenants ? null : "t-acme", allTenants, isPlatformAdmin: true, permissions, authMethod: "session" });

describe.each(cases)("$name", ({ permission, readsAllTenants, send }) => {
    beforeEach(() => {
        mocks.history.mockResolvedValue([]);
        mocks.credential.mockRejectedValue(new Error("not reached"));
    });

    it("lets a platform admin in a tenant through", async () => {
        mocks.ctx = admin(false);
        expect((await send()).status).toBe(200);
    });

    it("holds a platform admin in All tenants to what that view allows", async () => {
        mocks.ctx = admin(true);
        expect((await send()).status).toBe(403);

        // A saved login belongs to one tenant, so its check refuses All tenants with the permission too.
        mocks.ctx = admin(true, permission);
        expect((await send()).status).toBe(readsAllTenants ? 200 : 403);
    });

    it("refuses someone without the permission", async () => {
        mocks.ctx = { ...admin(false), isPlatformAdmin: false };
        expect((await send()).status).toBe(403);
    });
});
