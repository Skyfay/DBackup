// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionError, ValidationError } from "@/lib/logging/errors";

/** The route behind the path fields of the restore page: who may ask, what it answers and what it logs. */

const mocks = vi.hoisted(() => ({ ctx: null as null | { userId: string; permissions: string[] }, check: vi.fn(), logProbe: vi.fn(async () => undefined) }));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/adapters", () => ({ registerAdapters: vi.fn() }));
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext: async () => mocks.ctx,
    checkPermissionWithContext: (ctx: { permissions: string[] }, permission: string) => {
        if (!ctx.permissions.includes(permission)) throw new PermissionError(permission);
    },
}));
vi.mock("@/services/adapters/adapter-audit", () => ({ connectionName: async () => "Shop server" }));
vi.mock("@/services/adapters/probe-audit", () => ({ logProbe: mocks.logProbe }));
vi.mock("@/services/restore/file-target-check", () => ({ checkFileTargets: mocks.check }));

import { connectionReadRoutes } from "@/server/routes/connection-reads";
import { routeHandler } from "../server/serve-routes";
const POST = routeHandler(connectionReadRoutes, "POST", "/api/adapters/:id/restore-target");

const ask = (body: unknown) => POST(new Request("http://localhost/api/adapters/src/restore-target", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "src" }) });
const rights = { anyPath: false, onThisServer: false, inContainer: false, login: null };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.ctx = { userId: "u", permissions: ["storage:restore", "sources:view"] };
    mocks.check.mockResolvedValue({ rights, targets: [], looked: false });
});

describe("POST /api/adapters/[id]/restore-target", () => {
    it("answers nobody without a login, the right to restore and the right to see databases", async () => {
        mocks.ctx = null;
        expect((await ask({ databases: [] })).status).toBe(401);
        for (const permissions of [["storage:restore"], ["sources:view", "sources:write"]]) {
            mocks.ctx = { userId: "u", permissions };
            expect((await ask({ databases: [] })).status).toBe(403);
        }
        expect(mocks.check).not.toHaveBeenCalled();
    });

    it("answers what the caller may do and logs only a look at the server", async () => {
        const res = await ask({ databases: [] });
        expect(await res.json()).toEqual({ success: true, data: { rights, targets: [] } });
        expect(mocks.logProbe).not.toHaveBeenCalled();

        mocks.check.mockResolvedValue({ rights, targets: [], looked: true });
        await ask({ databases: [{ originalName: "a.db", targetPath: "/x/a.db" }] });
        expect(mocks.check).toHaveBeenLastCalledWith("src", [{ originalName: "a.db", name: undefined, path: "/x/a.db" }], mocks.ctx);
        expect(mocks.logProbe).toHaveBeenCalledWith(mocks.ctx, "target_check", { record: { id: "src", name: "Shop server" } }, true);
    });

    it("refuses a name and a path for one database, and anything that is no list", async () => {
        expect((await ask({ databases: [{ originalName: "a", targetName: "a", targetPath: "/a" }] })).status).toBe(400);
        expect((await ask({ databases: "a" })).status).toBe(400);
        expect((await ask(null)).status).toBe(400);
    });

    it("keeps what a server said out of the answer", async () => {
        mocks.check.mockRejectedValue(new Error("ssh: secret detail"));
        const res = await ask({ databases: [] });
        expect(res.status).toBe(500);
        expect(JSON.stringify(await res.json())).not.toContain("secret detail");
        expect(mocks.logProbe).toHaveBeenCalledWith(mocks.ctx, "target_check", expect.anything(), false);

        mocks.check.mockRejectedValue(new ValidationError("Only the databases of SQLite and Firebird are files."));
        expect((await ask({ databases: [] })).status).toBe(400);
    });
});
