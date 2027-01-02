// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PermissionError } from "@/lib/logging/errors";

const mocks = vi.hoisted(() => ({
    getAuthContext: vi.fn(),
    getIndex: vi.fn(),
    getBackups: vi.fn(),
    getExecution: vi.fn(),
    getBackup: vi.fn(),
    checkNow: vi.fn(),
    getPlan: vi.fn(),
    logFor: vi.fn(),
}));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/adapters", () => ({ registerAdapters: vi.fn() }));

// The real checks, reduced to the permission list of the context.
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext: (...args: unknown[]) => mocks.getAuthContext(...args),
    checkPermissionWithContext: (ctx: { permissions: string[] }, permission: string) => {
        if (!ctx.permissions.includes(permission)) throw new PermissionError(permission);
    },
    tenantOf: (ctx: { tenantId: string | null }) => {
        if (!ctx.tenantId) throw new PermissionError("a tenant", { message: "All tenants only reads." });
        return ctx.tenantId;
    },
}));

vi.mock("@/services/storage/explorer-service", () => ({
    storageExplorerService: {
        getIndex: (...args: unknown[]) => mocks.getIndex(...args),
        getBackups: (...args: unknown[]) => mocks.getBackups(...args),
        getExecution: (...args: unknown[]) => mocks.getExecution(...args),
        getBackup: (...args: unknown[]) => mocks.getBackup(...args),
        checkNow: (...args: unknown[]) => mocks.checkNow(...args),
    },
}));

vi.mock("@/services/audit-service", () => ({ auditService: { logFor: (...args: unknown[]) => mocks.logFor(...args) } }));
vi.mock("@/services/storage/backup-audit", () => ({ destinationAuditName: async (id: string) => ({ nas: "Office NAS", r2: "R2" })[id] ?? null }));

vi.mock("@/services/storage/explorer-plan-service", () => ({
    storageExplorerPlanService: { getPlan: (...args: unknown[]) => mocks.getPlan(...args) },
}));

import { backupRoutes } from "@/server/routes/backups";
import { routeHandler } from "../server/serve-routes";
const getIndex = routeHandler(backupRoutes, "GET", "/api/storage/explorer");
const getBackups = routeHandler(backupRoutes, "GET", "/api/storage/explorer/runs");
const getExecution = routeHandler(backupRoutes, "GET", "/api/storage/explorer/execution");
const getBackup = routeHandler(backupRoutes, "GET", "/api/storage/explorer/backup");
const refresh = routeHandler(backupRoutes, "POST", "/api/storage/explorer/refresh");
const getPlan = routeHandler(backupRoutes, "GET", "/api/storage/explorer/plan");

const signedIn = (...permissions: string[]) => mocks.getAuthContext.mockResolvedValue({ userId: "u1", permissions, isPlatformAdmin: false, tenantId: "default" });
const backups = () => getBackups(new Request("http://localhost/api/storage/explorer/runs"));
const plan = () => getPlan(new Request("http://localhost/api/storage/explorer/plan"));
const execution = (path?: string) =>
    getExecution(new Request(`http://localhost/api/storage/explorer/execution${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`));
const backup = (path?: string) =>
    getBackup(new Request(`http://localhost/api/storage/explorer/backup${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`));
const check = (body: unknown) =>
    refresh(new Request("http://localhost/api/storage/explorer/refresh", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));

describe("Backups page API", () => {
    beforeEach(() => {
        mocks.getIndex.mockResolvedValue({ destinations: [], jobs: [] });
        mocks.getBackups.mockResolvedValue({ runs: [] });
        mocks.getExecution.mockResolvedValue(null);
        mocks.getPlan.mockResolvedValue({ timezone: "UTC", days: 7, jobs: [] });
    });

    it("turns away a request without a session", async () => {
        mocks.getAuthContext.mockResolvedValue(null);

        expect((await getIndex()).status).toBe(401);
        expect((await backups()).status).toBe(401);
        expect((await execution("Shop/a.tar")).status).toBe(401);
        expect((await plan()).status).toBe(401);
    });

    it("needs the permission to read storage before it loads anything", async () => {
        signedIn(PERMISSIONS.JOBS.READ);

        expect((await getIndex()).status).toBe(403);
        expect((await backups()).status).toBe(403);
        expect((await execution("Shop/a.tar")).status).toBe(403);
        expect((await plan()).status).toBe(403);
        expect(mocks.getPlan).not.toHaveBeenCalled();
        expect(mocks.getIndex).not.toHaveBeenCalled();
        expect(mocks.getBackups).not.toHaveBeenCalled();
        expect(mocks.getExecution).not.toHaveBeenCalled();
    });

    it("answers with what the schedules plan in the usual envelope", async () => {
        signedIn(PERMISSIONS.STORAGE.READ);
        const response = await plan();

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true, data: { timezone: "UTC", days: 7, jobs: [] } });
    });

    it("answers with the index in the usual envelope", async () => {
        signedIn(PERMISSIONS.STORAGE.READ);

        const response = await getIndex();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true, data: { destinations: [], jobs: [] } });
    });

    it("answers with every backup in the usual envelope", async () => {
        signedIn(PERMISSIONS.STORAGE.READ);

        const response = await backups();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true, data: { runs: [] } });
    });

    it("looks up the run of one backup by its path and needs that path", async () => {
        signedIn(PERMISSIONS.STORAGE.READ);
        mocks.getExecution.mockResolvedValue({ id: "exec-1", status: "Partial", startedAt: "2026-09-24T03:00:00.000Z", endedAt: null });

        expect((await execution()).status).toBe(400);
        const response = await execution("Shop nightly/a b.tar");
        expect(mocks.getExecution).toHaveBeenCalledWith("Shop nightly/a b.tar", null);
        expect(await response.json()).toMatchObject({ success: true, data: { id: "exec-1", status: "Partial" } });
    });

    it("names the tenant of the run only in All tenants, and only by an id", async () => {
        const inTenant = (query: string) => getExecution(new Request(`http://localhost/api/storage/explorer/execution?path=a.tar&${query}`));

        signedIn(PERMISSIONS.STORAGE.READ);
        expect((await inTenant("tenant=globex")).status).toBe(200);
        // Inside a tenant every run is of that tenant anyway.
        expect(mocks.getExecution).toHaveBeenLastCalledWith("a.tar", null);

        mocks.getAuthContext.mockResolvedValue({ userId: "u1", permissions: [PERMISSIONS.STORAGE.READ], isPlatformAdmin: true, tenantId: null, allTenants: true });
        expect((await inTenant("tenant=globex")).status).toBe(200);
        expect(mocks.getExecution).toHaveBeenLastCalledWith("a.tar", "globex");
        mocks.getExecution.mockClear();
        expect((await inTenant(`tenant=${encodeURIComponent("globex' OR 1")}`)).status).toBe(400);
        expect((await inTenant(`tenant=${"a".repeat(201)}`)).status).toBe(400);
        expect(mocks.getExecution).not.toHaveBeenCalled();
    });

    it("finds one backup by its path for the Database Explorer, behind the permission to read storage", async () => {
        mocks.getBackup.mockResolvedValue({ run: null, job: null, chain: null, destinations: [] });

        mocks.getAuthContext.mockResolvedValue(null);
        expect((await backup("Shop nightly/a.tar")).status).toBe(401);
        signedIn(PERMISSIONS.SOURCES.VIEW);
        expect((await backup("Shop nightly/a.tar")).status).toBe(403);

        signedIn(PERMISSIONS.STORAGE.READ);
        expect((await backup()).status).toBe(400);
        const response = await backup("Shop nightly/a.tar");
        expect(mocks.getBackup).toHaveBeenCalledWith("Shop nightly/a.tar");
        expect(await response.json()).toMatchObject({ success: true, data: { run: null } });
    });

    it("starts Check now for the named destinations and answers at once", async () => {
        mocks.checkNow.mockResolvedValue(["nas"]);

        mocks.getAuthContext.mockResolvedValue(null);
        expect((await check({ destinationIds: ["nas"] })).status).toBe(401);

        signedIn(PERMISSIONS.JOBS.READ);
        expect((await check({ destinationIds: ["nas"] })).status).toBe(403);

        signedIn(PERMISSIONS.STORAGE.READ);
        expect((await check({ destinationIds: [] })).status).toBe(400);
        expect(mocks.checkNow).not.toHaveBeenCalled();

        const response = await check({ destinationIds: ["nas", "r2"] });
        expect(await response.json()).toEqual({ success: true, data: { listing: ["nas"] } });
        expect(mocks.checkNow).toHaveBeenCalledWith(["nas", "r2"]);
    });

    it("notes the destinations Check now started for in the audit log, and nothing when none started", async () => {
        signedIn(PERMISSIONS.STORAGE.READ);
        mocks.logFor.mockClear();
        mocks.checkNow.mockResolvedValue(["nas"]);

        await check({ destinationIds: ["nas", "r2"] });
        expect(mocks.logFor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: "u1" }), "EXECUTE", "ADAPTER", { action: "storage_check", names: ["Office NAS"], success: true });

        mocks.logFor.mockClear();
        mocks.checkNow.mockResolvedValue([]);
        await check({ destinationIds: ["r2"] });
        expect(mocks.logFor).not.toHaveBeenCalled();
    });

    it("starts no Check now in All tenants, which only reads", async () => {
        mocks.checkNow.mockClear();
        mocks.getAuthContext.mockResolvedValue({ userId: "u1", permissions: [PERMISSIONS.STORAGE.READ], isPlatformAdmin: true, tenantId: null, allTenants: true });

        expect((await check({ destinationIds: ["nas"] })).status).toBe(403);
        expect(mocks.checkNow).not.toHaveBeenCalled();
    });
});
