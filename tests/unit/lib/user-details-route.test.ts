// @vitest-environment node
/**
 * The panel of a user names the addresses of their sessions, their passkeys and how they sign in,
 * so it opens only an account the caller may see, and answers any other like one that is gone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock } from "@/lib/testing/prisma-mock";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PermissionError } from "@/lib/logging/errors";

type Ctx = { userId: string; tenantId: string | null; allTenants: boolean; isPlatformAdmin: boolean; permissions: string[]; authMethod: "session" | "apikey" };

const mocks = vi.hoisted(() => ({
    ctx: null as null | Ctx,
    details: vi.fn(),
}));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn(async () => ({ session: { id: "s-viewer" } })) } } }));
vi.mock("@/lib/auth/access-control", () => {
    const has = (ctx: Ctx, permission: string) => (ctx.isPlatformAdmin && !ctx.allTenants) || ctx.permissions.includes(permission);
    return {
        getAuthContext: async () => mocks.ctx,
        hasPermissionWithContext: has,
        checkPermissionWithContext: (ctx: Ctx, permission: string) => {
            if (!has(ctx, permission)) throw new PermissionError(permission);
        },
        checkAnyPermissionWithContext: (ctx: Ctx, wanted: string[]) => {
            if (!wanted.some((permission) => has(ctx, permission))) throw new PermissionError(wanted.join(" or "));
        },
    };
});
vi.mock("@/services/user/user-details", () => ({ getUserDetails: (...args: unknown[]) => mocks.details(...args) }));

const { peopleRoutes } = await import("@/server/routes/people");
const { routeHandler } = await import("../server/serve-routes");
const GET = routeHandler(peopleRoutes, "GET", "/api/users/:id");

const open = (id: string) => GET(new Request(`http://localhost/api/users/${id}`), { params: Promise.resolve({ id }) });
const viewer = (tenantId: string | null, ...permissions: string[]): Ctx => ({ userId: "lena", tenantId, allTenants: false, isPlatformAdmin: false, permissions: [PERMISSIONS.USERS.READ, ...permissions], authMethod: "session" });

describe("GET /api/users/[id]", () => {
    beforeEach(() => {
        mocks.details.mockResolvedValue({ id: "max", sessions: [{ ip: "203.0.113.7" }] });
        prismaMock.user.count.mockResolvedValue(0);
    });

    it("opens an account the tenant of the caller lists", async () => {
        mocks.ctx = viewer("t-acme");
        prismaMock.user.count.mockResolvedValue(1);

        const response = await open("max");

        expect(response.status).toBe(200);
        // With the view of the log the caller has, so the activity hides what the Audit log tab hides.
        expect(mocks.details).toHaveBeenCalledWith("max", "s-viewer", expect.any(Number), expect.objectContaining({ viewerId: "lena", reach: null }), true);
    });

    it("answers an account of another tenant like one that is gone, and reads nothing of it", async () => {
        mocks.ctx = viewer("t-acme");

        const response = await open("someone-of-globex");

        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ success: false, error: "The user no longer exists" });
        expect(mocks.details).not.toHaveBeenCalled();
    });

    it("opens any account for whoever may see the accounts of the platform, also in All tenants", async () => {
        mocks.ctx = { ...viewer(null, PERMISSIONS.PLATFORM.ACCOUNTS_READ), allTenants: true };
        expect((await open("someone-of-globex")).status).toBe(200);
        expect(prismaMock.user.count).not.toHaveBeenCalled();
    });

    it("refuses the panel in All tenants to whoever may not see the accounts of the platform, before anything is read", async () => {
        mocks.ctx = { ...viewer(null), allTenants: true };
        expect((await open("someone-of-globex")).status).toBe(403);
        expect(mocks.details).not.toHaveBeenCalled();
    });

    describe("for whoever may see the accounts of the platform, but not the users of their tenant", () => {
        const nina = (tenantId: string, tenants: string[] | "all"): Ctx => {
            prismaMock.user.findUnique.mockResolvedValue({ platformGroup: { allTenants: tenants === "all", tenants: tenants === "all" ? [] : tenants.map((id) => ({ tenantId: id })), platformPermissions: "[]", tenantPermissions: "[]" } } as never);
            return { ...viewer(tenantId), userId: "nina", permissions: [PERMISSIONS.PLATFORM.ACCOUNTS_READ] };
        };

        it("opens an account the list under Platform shows them", async () => {
            mocks.ctx = nina("t-acme", ["t-acme"]);
            prismaMock.user.count.mockResolvedValue(1);
            expect((await open("max")).status).toBe(200);
            expect(mocks.details).toHaveBeenCalledWith("max", "s-viewer", expect.any(Number), expect.anything(), true);
        });

        it("leaves out the keys and the activity of a tenant beyond their reach", async () => {
            mocks.ctx = nina("t-globex", ["t-acme"]);
            prismaMock.user.count.mockResolvedValue(1);
            expect((await open("max")).status).toBe(200);
            expect(mocks.details).toHaveBeenCalledWith("max", "s-viewer", expect.any(Number), expect.anything(), false);
        });

        it("answers an account beyond their reach like one that is gone, also one of the tenant they work in", async () => {
            mocks.ctx = nina("t-globex", ["t-acme"]);
            expect((await open("someone-of-globex")).status).toBe(404);
            // Asked once, by the reach: the people of the open tenant take the right to see its users.
            expect(prismaMock.user.count).toHaveBeenCalledTimes(1);
            expect(mocks.details).not.toHaveBeenCalled();
        });

        it("refuses an API key with that right alone, like the list does", async () => {
            mocks.ctx = { ...nina("t-acme", "all"), authMethod: "apikey" };
            expect((await open("max")).status).toBe(403);
        });
    });

    it("still needs the right to see the users", async () => {
        mocks.ctx = { ...viewer("t-acme"), permissions: [] };
        expect((await open("lena")).status).toBe(403);
    });
});
