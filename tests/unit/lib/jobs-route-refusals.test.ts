// @vitest-environment node
/**
 * A job that links a record of another tenant, which `assertOwnRecords` refuses with a
 * ValidationError, answers 400 over the API like the other routes, never 500 as if DBackup broke.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ValidationError, ConflictError, NotFoundError } from "@/lib/logging/errors";

const mocks = vi.hoisted(() => ({ createJob: vi.fn(), updateJob: vi.fn(), deleteJob: vi.fn(), logFor: vi.fn() }));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext: async () => ({ userId: "u-1", tenantId: "acme", permissions: ["jobs:write"], isPlatformAdmin: false, authMethod: "apikey" }),
    checkPermissionWithContext: vi.fn(),
    hasPermissionWithContext: () => true,
}));
vi.mock("@/services/jobs/job-service", () => ({ jobService: { createJob: mocks.createJob, updateJob: mocks.updateJob, deleteJob: mocks.deleteJob } }));
vi.mock("@/services/jobs/job-list-service", () => ({ getJobList: vi.fn() }));
vi.mock("@/services/jobs/job-audit", () => ({ jobAuditSnapshot: vi.fn(async () => null), jobChangeDetails: vi.fn() }));
vi.mock("@/services/audit-service", () => ({ auditService: { logFor: mocks.logFor } }));

const { jobRoutes } = await import("@/server/routes/jobs");
const { routeHandler } = await import("../server/serve-routes");
const jobs = { GET: routeHandler(jobRoutes, "GET", "/api/jobs"), POST: routeHandler(jobRoutes, "POST", "/api/jobs") };
const job = { DELETE: routeHandler(jobRoutes, "DELETE", "/api/jobs/:id"), PUT: routeHandler(jobRoutes, "PUT", "/api/jobs/:id") };

const request = (method: string, body: unknown) => new Request("http://dbackup.test/api/jobs", { method, body: JSON.stringify(body) });
const JOB = { name: "Nightly", schedule: "0 2 * * *", destinations: [{ configId: "globex-nas" }] };
const FOREIGN = new ValidationError("A storage connection the job names is not one of this tenant.");

describe("a job that names a record of another tenant over the API", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.createJob.mockRejectedValue(FOREIGN);
        mocks.updateJob.mockRejectedValue(FOREIGN);
    });

    it("is refused with 400 and the sentence of the refusal on create", async () => {
        const response = await jobs.POST(request("POST", JOB));

        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe(FOREIGN.message);
        expect(mocks.logFor).not.toHaveBeenCalled();
    });

    it("is refused with 400 and the sentence of the refusal on update", async () => {
        const response = await job.PUT(request("PUT", JOB), { params: Promise.resolve({ id: "job-1" }) });

        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe(FOREIGN.message);
        expect(mocks.logFor).not.toHaveBeenCalled();
    });

    it("still answers 409 for a name that is taken", async () => {
        mocks.createJob.mockRejectedValue(new ConflictError('A job with the name "Nightly" already exists.'));
        expect((await jobs.POST(request("POST", JOB))).status).toBe(409);
    });
});

describe("deleting a job over the API", () => {
    const remove = () => job.DELETE(new Request("http://dbackup.test/api/jobs/job-1", { method: "DELETE" }), { params: Promise.resolve({ id: "job-1" }) });

    beforeEach(() => vi.clearAllMocks());

    it("answers a refusal of the service with its own status and sentence", async () => {
        mocks.deleteJob.mockRejectedValue(new NotFoundError("Job", "job-1"));
        const response = await remove();

        expect(response.status).toBe(404);
        expect(mocks.logFor).not.toHaveBeenCalled();
    });

    it("answers a failure with a fixed sentence, never the words of the error", async () => {
        mocks.deleteJob.mockRejectedValue(new Error("SQLITE_BUSY: database is locked at /data/dbackup.db"));
        const response = await remove();

        expect(response.status).toBe(500);
        expect(JSON.stringify(await response.json())).not.toContain("/data/dbackup.db");
    });
});
