// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock } from "@/lib/testing/prisma-mock";

const mocks = vi.hoisted(() => ({
    logFor: vi.fn(),
    deleteJob: vi.fn(),
    deleteJobs: vi.fn(),
    deleteAdapter: vi.fn(),
    deleteCredentialProfiles: vi.fn(),
}));

// An admin who may change the settings, unless a test takes that away.
const ADMIN = ["jobs:write", "destinations:read", "destinations:write", "credentials:delete", "tenant-settings:write"];
const ctx = { userId: "u1", permissions: [...ADMIN], isPlatformAdmin: false, authMethod: "session", apiKeyId: undefined };

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
// The configuration backup goes through nothing here.
vi.mock("@/services/config/config-backup-targets", () => ({ getConfigBackupTargets: async () => ({ storageId: null, profileId: null, credentialIds: [] }) }));
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext: async () => ctx,
    checkPermissionWithContext: () => undefined,
    hasPermissionWithContext: (context: typeof ctx, permission: string) => context.isPlatformAdmin || context.permissions.includes(permission),
}));
// The records by their names, read before a bulk route changes them.
vi.mock("@/services/audit/record-names", () => {
    const named = async (ids: string[]) => new Map(ids.map((id) => [id, `Name of ${id}`]));
    return {
        jobNames: named,
        connectionNames: named,
        credentialNames: named,
        changedNames: (succeeded: string[], names: Map<string, string>) => succeeded.flatMap((id) => names.get(id) ?? []),
    };
});
vi.mock("@/services/audit-service", () => ({ auditService: { log: vi.fn(), logFor: mocks.logFor } }));
vi.mock("@/services/jobs/job-service", () => ({ jobService: { deleteJob: mocks.deleteJob, deleteJobs: mocks.deleteJobs } }));
vi.mock("@/services/adapters/adapter-service", () => ({ deleteAdapter: mocks.deleteAdapter }));
vi.mock("@/services/auth/credential-service", () => ({ deleteCredentialProfiles: mocks.deleteCredentialProfiles }));

const { credentialRoutes } = await import("@/server/routes/credentials");
const { jobRoutes } = await import("@/server/routes/jobs");
const { connectionRoutes } = await import("@/server/routes/connections");
const { routeHandler } = await import("../server/serve-routes");
const deleteJobRoute = routeHandler(jobRoutes, "DELETE", "/api/jobs/:id");
const bulkJobsRoute = routeHandler(jobRoutes, "POST", "/api/jobs/bulk");
const deleteAdapterRoute = routeHandler(connectionRoutes, "DELETE", "/api/adapters/:id");
const bulkCredentialsRoute = routeHandler(credentialRoutes, "POST", "/api/credentials/bulk");

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (url: string, body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) });

describe("the delete routes and Recently deleted", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        ctx.permissions = [...ADMIN];
        mocks.deleteJob.mockResolvedValue({ name: "Shop nightly" });
        mocks.deleteJobs.mockImplementation(async (ids: string[]) => ({ succeeded: ids, failed: [] }));
        mocks.deleteAdapter.mockResolvedValue({ name: "Old NAS" });
        mocks.deleteCredentialProfiles.mockImplementation(async (ids: string[]) => ({ succeeded: ids, failed: [] }));
        prismaMock.adapterConfig.findUnique.mockResolvedValue({ type: "storage" } as never);
    });

    it("moves a job to Recently deleted by default, naming who deleted it", async () => {
        await deleteJobRoute(new Request("http://localhost/api/jobs/job-1", { method: "DELETE" }), params("job-1"));

        expect(mocks.deleteJob).toHaveBeenCalledWith("job-1", { permanently: false, by: "u1" });
        expect(mocks.logFor).toHaveBeenCalledWith(ctx, "DELETE", "JOB", { name: "Shop nightly" }, "job-1");
    });

    it("deletes at once with ?permanently=true and says so in the audit log", async () => {
        await deleteJobRoute(new Request("http://localhost/api/jobs/job-1?permanently=true", { method: "DELETE" }), params("job-1"));
        await deleteAdapterRoute(new Request("http://localhost/api/adapters/nas?permanently=true", { method: "DELETE" }), params("nas"));

        expect(mocks.deleteJob).toHaveBeenCalledWith("job-1", { permanently: true, by: "u1" });
        expect(mocks.logFor).toHaveBeenCalledWith(ctx, "DELETE", "JOB", { name: "Shop nightly", permanently: true }, "job-1");
        expect(mocks.deleteAdapter).toHaveBeenCalledWith("nas", { permanently: true, by: "u1" });
    });

    it("refuses a permanent delete, one or several, from someone who may not change the settings", async () => {
        ctx.permissions = ADMIN.filter((permission) => permission !== "tenant-settings:write");

        const single = await deleteJobRoute(new Request("http://localhost/api/jobs/job-1?permanently=true", { method: "DELETE" }), params("job-1"));
        const connection = await deleteAdapterRoute(new Request("http://localhost/api/adapters/nas?permanently=true", { method: "DELETE" }), params("nas"));
        const bulk = await bulkCredentialsRoute(post("http://localhost/api/credentials/bulk", { action: "delete", ids: ["c"], permanently: true }));

        expect([single.status, connection.status, bulk.status]).toEqual([403, 403, 403]);
        expect(await single.json()).toMatchObject({ success: false, error: "Deleting permanently needs the right to change the settings." });
        expect(mocks.deleteJob).not.toHaveBeenCalled();
        expect(mocks.deleteAdapter).not.toHaveBeenCalled();
        expect(mocks.deleteCredentialProfiles).not.toHaveBeenCalled();

        // Into Recently deleted it still goes.
        await deleteJobRoute(new Request("http://localhost/api/jobs/job-1", { method: "DELETE" }), params("job-1"));
        expect(mocks.deleteJob).toHaveBeenCalledWith("job-1", { permanently: false, by: "u1" });
    });

    it("passes permanently of a bulk delete on, and refuses it when it is not a yes or no", async () => {
        await bulkJobsRoute(post("http://localhost/api/jobs/bulk", { action: "delete", ids: ["a", "b"], permanently: true }));
        await bulkCredentialsRoute(post("http://localhost/api/credentials/bulk", { action: "delete", ids: ["c"] }));
        const refused = await bulkJobsRoute(post("http://localhost/api/jobs/bulk", { action: "delete", ids: ["a"], permanently: "yes" }));

        expect(mocks.deleteJobs).toHaveBeenCalledTimes(1);
        expect(mocks.deleteJobs).toHaveBeenCalledWith(["a", "b"], { permanently: true, by: "u1" });
        expect(mocks.deleteCredentialProfiles).toHaveBeenCalledWith(["c"], { permanently: false, by: "u1" });
        expect(refused.status).toBe(400);
        // Each entry names the records it deleted, read before they were gone.
        expect(mocks.logFor).toHaveBeenCalledWith(expect.anything(), "DELETE", "CREDENTIAL", expect.objectContaining({ names: ["Name of c"] }));
    });
});
