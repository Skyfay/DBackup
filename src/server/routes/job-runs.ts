import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { NotFoundError } from "@/lib/logging/errors";
import type { TriggerInfo } from "@/lib/runner";
import { auditService } from "@/services/audit-service";
import { apiKeyService } from "@/services/auth/api-key-service";
import { backupService } from "@/services/backup/backup-service";
import { jobAuditName } from "@/services/jobs/job-audit";
import { getJobRunHistory } from "@/services/jobs/job-list-service";
import { JOB_MAX_PAGE_SIZE, listJobPage } from "@/services/jobs/job-page-service";
import { JOB_FILTER_VALUES, JOB_SORTS } from "@/services/jobs/job-page-types";
import { getJobTimeline } from "@/services/jobs/job-timeline-service";
import { getScheduleLoad } from "@/services/jobs/schedule-load-service";
import { userService } from "@/services/user/user-service";
import { apiRoute, readBody, refuse } from "../api-route";

const ListQuery = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(JOB_MAX_PAGE_SIZE).default(25),
    filter: z.enum(JOB_FILTER_VALUES).default("all"),
    search: z.string().max(200).optional(),
    sort: z.enum(JOB_SORTS).default("createdAt"),
    order: z.enum(["asc", "desc"]).optional(),
    tenant: z.array(z.string().min(1).max(200)).max(500),
    id: z.array(z.string().min(1).max(200)).max(JOB_MAX_PAGE_SIZE),
});

const RunBody = z.object({ lock: z.boolean().optional() }).optional();

/** Starting a job and what the page Jobs shows of their runs. */
export function jobRunRoutes(app: FastifyInstance): void {
    /** Starts a run of a job now. `lock` in the body locks the backup it makes. */
    apiRoute(app, {
        method: "POST",
        url: "/api/jobs/:id/run",
        // Locking the backup this run makes is part of running the job, as CI keys with only
        // jobs:execute have done since the lock came. It takes no backup away from anyone.
        requires: PERMISSIONS.JOBS.EXECUTE,
        failure: "The job could not be started. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, request }) => {
            // A body is optional, and one that is no JSON counts as none, like a form an old script sends.
            const read = (request.headers.get("content-type") ?? "").includes("application/json") ? await readBody(request, RunBody, "Invalid request body") : undefined;
            if (read?.refused) return read.refused;
            const lock = read?.body?.lock;

            const trigger: TriggerInfo = ctx.authMethod === "apikey" && ctx.apiKeyId
                ? { type: "Api", label: (await apiKeyService.getById(ctx.apiKeyId)).name }
                : { type: "Manual", label: (await userService.nameOf(ctx.userId)) ?? "Unknown" };

            let result: Awaited<ReturnType<typeof backupService.executeJob>>;
            try {
                result = await backupService.executeJob(id, trigger, { lock });
            } catch (error: unknown) {
                // A job of another tenant is answered like one that does not exist.
                if (error instanceof NotFoundError) return refuse(404, "Job not found");
                throw error;
            }

            if (result.success) {
                const name = await jobAuditName(id);
                await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.JOB, {
                    ...(name ? { name } : {}),
                    executionId: result.executionId,
                    trigger: ctx.authMethod === "apikey" ? "api" : "manual",
                    lock: lock ?? false,
                    // The key has a column of its own now, the details keep it for readers that look here.
                    ...(ctx.apiKeyId ? { apiKeyId: ctx.apiKeyId } : {}),
                }, id);
            }
            return Response.json(result);
        },
    });

    /**
     * The latest runs of one job with their length and size, its success rate over the last 30 days
     * and its last successful run, for the details of the job.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/jobs/:id/runs",
        requires: PERMISSIONS.JOBS.READ,
        failure: "Failed to load the runs",
        handler: async ({ params }) => Response.json({ success: true, data: await getJobRunHistory(params.id) }),
    });

    /**
     * One page of the jobs of the Jobs page, newest first unless `sort` and `order` say otherwise, with
     * how many jobs each quick filter holds and the numbers above the list. `filter` is a quick filter
     * (attention, running, paused), `search` a part of the name, `tenant` may repeat in All tenants, and
     * `id` may repeat to read those jobs whatever the filters, like the one a link opens.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/jobs/list",
        requires: PERMISSIONS.JOBS.READ,
        query: ListQuery,
        invalid: "Invalid query parameters",
        failure: "Failed to load the jobs",
        handler: async ({ ctx, query }) => {
            const data = await listJobPage({
                page: query.page,
                pageSize: query.pageSize,
                filter: query.filter,
                search: query.search,
                sort: query.sort,
                // The newest first and names from A, unless the order is given.
                desc: query.order ? query.order === "desc" : query.sort === "createdAt",
                // The Tenant filter of All tenants. Inside a tenant every job is of that tenant anyway.
                tenantIds: ctx.allTenants ? query.tenant : [],
                ids: query.id,
            }, { byTenant: ctx.allTenants });
            return Response.json({ success: true, data });
        },
    });

    /**
     * The schedules of the enabled jobs with how long a run of each takes, the slots of the queue and
     * the scheduler's time zone, so the schedule picker can warn before runs would have to wait.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/jobs/schedules",
        requires: PERMISSIONS.JOBS.READ,
        failure: "Failed to load the schedules",
        handler: async () => Response.json({ success: true, data: await getScheduleLoad() }),
    });

    /**
     * The runs of every job a week back and a week ahead, for the Timeline and Upcoming views of the
     * Jobs page: what ran, what runs and waits now, and what the schedules plan with their usual
     * length and where the queue makes one wait.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/jobs/timeline",
        requires: PERMISSIONS.JOBS.READ,
        failure: "Failed to load the timeline",
        handler: async () => Response.json({ success: true, data: await getJobTimeline() }),
    });
}
