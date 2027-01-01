// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PermissionError } from "@/lib/logging/errors";

const mocks = vi.hoisted(() => ({
    getAuthContext: vi.fn(),
    getAdapterTypes: vi.fn(),
    getConnectionDetails: vi.fn(),
}));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));

// The real checks, reduced to the permission list of the context.
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext: (...args: unknown[]) => mocks.getAuthContext(...args),
    hasPermissionWithContext: (ctx: { permissions: string[] }, permission: string) => ctx.permissions.includes(permission),
    checkPermissionWithContext: (ctx: { permissions: string[] }, permission: string) => {
        if (!ctx.permissions.includes(permission)) throw new PermissionError(permission);
    },
}));

vi.mock("@/services/adapters/adapter-service", () => ({ getAdapterTypes: (...args: unknown[]) => mocks.getAdapterTypes(...args) }));
vi.mock("@/services/adapters/connection-details", () => ({ getConnectionDetails: (...args: unknown[]) => mocks.getConnectionDetails(...args) }));

import { connectionReadRoutes } from "@/server/routes/connection-reads";
import { routeHandler } from "../server/serve-routes";
const GET = routeHandler(connectionReadRoutes, "GET", "/api/adapters/:id/details");

const call = (id = "pg") => GET(new Request(`http://localhost/api/adapters/${id}/details`), { params: Promise.resolve({ id }) });
const signedIn = (...permissions: string[]) => mocks.getAuthContext.mockResolvedValue({ userId: "u1", permissions, isPlatformAdmin: false });

describe("GET /api/adapters/[id]/details", () => {
    beforeEach(() => {
        mocks.getAdapterTypes.mockResolvedValue(["database"]);
        mocks.getConnectionDetails.mockResolvedValue({ usage: null, lastPassedAt: null, averageLatencyMs: null, versions: [] });
    });

    it("turns away a request without a session", async () => {
        mocks.getAuthContext.mockResolvedValue(null);

        expect((await call()).status).toBe(401);
    });

    it("answers 404 for a connection that does not exist", async () => {
        signedIn(PERMISSIONS.SOURCES.VIEW);
        mocks.getAdapterTypes.mockResolvedValue([]);

        expect((await call("missing")).status).toBe(404);
    });

    it("answers a user who may not read this kind of connection like a missing one, never naming its kind", async () => {
        signedIn(PERMISSIONS.DESTINATIONS.READ);
        mocks.getAdapterTypes.mockResolvedValue([]);
        const missing = await (await call("missing")).json();

        mocks.getAdapterTypes.mockResolvedValue(["database"]);
        const response = await call();

        expect(response.status).toBe(404);
        expect(await response.json()).toEqual(missing);
        expect(mocks.getConnectionDetails).not.toHaveBeenCalled();
    });

    it("shows the jobs only to a user who may view jobs", async () => {
        signedIn(PERMISSIONS.SOURCES.VIEW);
        await call();
        expect(mocks.getConnectionDetails).toHaveBeenLastCalledWith("pg", { includeUsage: false });

        signedIn(PERMISSIONS.SOURCES.VIEW, PERMISSIONS.JOBS.READ);
        await call();
        expect(mocks.getConnectionDetails).toHaveBeenLastCalledWith("pg", { includeUsage: true });
    });
});
