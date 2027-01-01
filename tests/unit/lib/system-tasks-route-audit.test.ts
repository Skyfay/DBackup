// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    ctx: { userId: "u1", permissions: ["settings:write"], isPlatformAdmin: false, authMethod: "session" },
    settings: new Map<string, { schedule: string; runOnStartup: boolean; enabled: boolean }>(),
    log: vi.fn(),
    runTask: vi.fn(),
    getKey: vi.fn(),
}));

vi.mock("@/lib/logging/logger", () => ({
    logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext: vi.fn(async () => mocks.ctx),
    checkPermissionWithContext: vi.fn(),
}));
vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: vi.fn().mockResolvedValue(new Headers()), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/server/scheduler", () => ({ scheduler: { refresh: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("@/services/audit-service", () => ({ auditService: { log: (...args: unknown[]) => mocks.log(...args) } }));
vi.mock("@/lib/prisma", () => ({ default: { user: { findUnique: vi.fn().mockResolvedValue({ name: "Ada" }) } } }));
vi.mock("@/services/auth/api-key-service", () => ({ apiKeyService: { getById: (...args: unknown[]) => mocks.getKey(...args) } }));
// A task stored in memory, so a change is what the next read returns.
vi.mock("@/services/system/system-task-service", () => {
    const task = (id: string) => mocks.settings.get(id) ?? { schedule: "0 0 * * *", runOnStartup: true, enabled: true };
    return {
        SYSTEM_TASKS: { CLEAN_OLD_LOGS: "system.clean_audit_logs" },
        DEFAULT_TASK_CONFIG: { "system.clean_audit_logs": { label: "Clean Old Data" } },
        systemTaskService: {
            getTaskConfig: async (id: string) => task(id).schedule,
            getTaskRunOnStartup: async (id: string) => task(id).runOnStartup,
            getTaskEnabled: async (id: string) => task(id).enabled,
            setTaskConfig: async (id: string, schedule: string) => void mocks.settings.set(id, { ...task(id), schedule }),
            setTaskRunOnStartup: async (id: string, runOnStartup: boolean) => void mocks.settings.set(id, { ...task(id), runOnStartup }),
            setTaskEnabled: async (id: string, enabled: boolean) => void mocks.settings.set(id, { ...task(id), enabled }),
            runTask: (...args: unknown[]) => mocks.runTask(...args),
            isRunning: () => false,
        },
    };
});

const { settingsRoutes } = await import("@/server/routes/settings");
const { routeHandler } = await import("../server/serve-routes");
const POST = routeHandler(settingsRoutes, "POST", "/api/settings/system-tasks");
const PUT = routeHandler(settingsRoutes, "PUT", "/api/settings/system-tasks");

/** A task belongs to the platform, so its entries go to the log of the home tenant. */
const PLATFORM = { tenantId: "default", apiKeyId: null };

const request = (method: string, body: unknown) => new Request("http://localhost/api/settings/system-tasks", { method, body: JSON.stringify(body) });

describe("the audit entries of system tasks", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.settings.clear();
        mocks.ctx = { userId: "u1", permissions: ["settings:write"], isPlatformAdmin: false, authMethod: "session" };
    });

    it("writes a new schedule by the name of the task with the schedule before and after", async () => {
        await POST(request("POST", { taskId: "system.clean_audit_logs", schedule: "0 4 * * *" }));

        expect(mocks.log).toHaveBeenCalledWith("u1", "UPDATE", "SYSTEM", {
            task: "Clean Old Data",
            name: "Clean Old Data",
            changes: [{ field: "Schedule", from: "0 0 * * *", to: "0 4 * * *" }],
        }, "system.clean_audit_logs", PLATFORM);
    });

    it("writes switching a task off as that", async () => {
        await POST(request("POST", { taskId: "system.clean_audit_logs", enabled: false }));

        expect(mocks.log).toHaveBeenCalledWith("u1", "UPDATE", "SYSTEM", { task: "Clean Old Data", name: "Clean Old Data", enabled: false }, "system.clean_audit_logs", PLATFORM);
    });

    it("names a task that was started by hand", async () => {
        mocks.runTask.mockResolvedValue("exec-1");

        await PUT(request("PUT", { taskId: "system.clean_audit_logs" }));

        expect(mocks.log).toHaveBeenCalledWith("u1", "EXECUTE", "SYSTEM", { task: "Clean Old Data", name: "Clean Old Data" }, "system.clean_audit_logs", PLATFORM);
        expect(mocks.runTask).toHaveBeenCalledWith("system.clean_audit_logs", "Manual", "Ada");
    });

    it("starts a task through the API in the name of the key, not its owner", async () => {
        mocks.ctx = { userId: "u1", permissions: ["settings:write"], isPlatformAdmin: false, authMethod: "apikey", apiKeyId: "k1" } as typeof mocks.ctx;
        mocks.getKey.mockResolvedValue({ id: "k1", name: "CI deploy" });
        mocks.runTask.mockResolvedValue("exec-2");

        await PUT(request("PUT", { taskId: "system.clean_audit_logs" }));

        expect(mocks.getKey).toHaveBeenCalledWith("k1");
        expect(mocks.runTask).toHaveBeenCalledWith("system.clean_audit_logs", "Api", "CI deploy");
        expect(mocks.log).toHaveBeenCalledWith("u1", "EXECUTE", "SYSTEM", { task: "Clean Old Data", name: "Clean Old Data" }, "system.clean_audit_logs", { tenantId: "default", apiKeyId: "k1" });
    });

    it("names the key of a change made through the API, in the log of the home tenant", async () => {
        mocks.ctx = { userId: "u1", permissions: ["settings:write"], isPlatformAdmin: false, authMethod: "apikey", apiKeyId: "k1" } as typeof mocks.ctx;

        await POST(request("POST", { taskId: "system.clean_audit_logs", enabled: false }));

        expect(mocks.log).toHaveBeenCalledWith("u1", "UPDATE", "SYSTEM", { task: "Clean Old Data", name: "Clean Old Data", enabled: false }, "system.clean_audit_logs", { tenantId: "default", apiKeyId: "k1" });
    });

    describe("the configuration backup, which only a platform admin with a session changes or starts", () => {
        const TASK = "system.config_backup";

        it.each([
            ["someone who may change the settings", { userId: "u1", permissions: ["settings:write"], isPlatformAdmin: false, authMethod: "session" }],
            ["an API key of a platform admin", { userId: "root", permissions: ["settings:write"], isPlatformAdmin: true, authMethod: "apikey", apiKeyId: "k1" }],
        ])("refuses its schedule, its switch and Run now to %s", async (_who, ctx) => {
            mocks.ctx = ctx as typeof mocks.ctx;

            expect((await POST(request("POST", { taskId: TASK, schedule: "* * * * *" }))).status).toBe(403);
            expect((await POST(request("POST", { taskId: TASK, enabled: true }))).status).toBe(403);
            expect((await PUT(request("PUT", { taskId: TASK }))).status).toBe(403);

            expect(mocks.settings.size).toBe(0);
            expect(mocks.runTask).not.toHaveBeenCalled();
            expect(mocks.log).not.toHaveBeenCalled();
        });

        it("lets a platform admin with a session change its schedule", async () => {
            mocks.ctx = { userId: "root", permissions: ["settings:write"], isPlatformAdmin: true, authMethod: "session" };

            expect((await POST(request("POST", { taskId: TASK, schedule: "0 4 * * *" }))).status).toBe(200);

            expect(mocks.settings.get(TASK)?.schedule).toBe("0 4 * * *");
        });
    });
});

