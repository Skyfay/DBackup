import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { cached } from "@/services/dashboard/cache";
import { getHistoryAttention } from "@/services/history/history-attention";
import { getRunDetail } from "@/services/history/run-detail-service";
import { RUN_MAX_PAGE_SIZE, getRunFacets, getRunOptions, getRunRow, getRunStats, listRuns } from "@/services/history/run-list-service";
import type { RunPage } from "@/services/history/run-types";
import { getExecutionHistoryFacets, getExecutionHistoryRow, listExecutionHistory } from "@/services/system/execution-history-service";
import { getTimezone } from "@/services/system/system-settings-service";
import { apiRoute, refuse } from "../api-route";

const OPTIONS_TTL_MS = 30 * 1000;
const INVALID = "Invalid query parameters";

const HistoryQuery = z.object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).optional(),
    scope: z.enum(["activity", "system", "all"]).optional(),
    type: z.array(z.string()),
    status: z.array(z.string()),
    trigger: z.array(z.string()),
    search: z.string().max(200).optional(),
    facets: z.enum(["true", "false"]).optional(),
});

const RunsQuery = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(RUN_MAX_PAGE_SIZE).default(25),
    type: z.array(z.string().max(100)).max(20),
    status: z.array(z.string().max(20)).max(10),
    job: z.array(z.string().max(100)).max(200),
    by: z.array(z.string().max(300)).max(200),
    search: z.string().max(200).optional(),
    tenant: z.array(z.string().min(1).max(200)).max(500),
});

/** The runs DBackup made: the public list, and what the page History reads. */
export function historyRoutes(app: FastifyInstance): void {
    /**
     * The runs page by page, newest first, without their logs, which `/api/executions/:id` gives.
     * `type`, `status` and `trigger` may repeat to match any of their values, and `facets=true`
     * adds how many runs each value of these three has.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/history",
        requires: PERMISSIONS.HISTORY.READ,
        query: HistoryQuery,
        invalid: INVALID,
        failure: "Failed to fetch history",
        handler: async ({ query: { page, pageSize, scope, type, status, trigger, search, facets: withFacets } }) => {
            const query = { page, pageSize, scope, types: type, statuses: status, triggers: trigger, search };
            const [result, facets, systemTimezone] = await Promise.all([
                listExecutionHistory(query),
                withFacets === "true" ? getExecutionHistoryFacets(query) : undefined,
                getTimezone(),
            ]);
            return Response.json({
                executions: result.data, total: result.total, page: result.page, pageSize: result.pageSize,
                ...(facets ? { facets } : {}), systemTimezone,
            });
        },
    });

    /** One run as a row of the list, also when it is not on the page that is loaded. */
    apiRoute(app, {
        method: "GET",
        url: "/api/history/:id",
        requires: PERMISSIONS.HISTORY.READ,
        failure: "Failed to fetch execution",
        handler: async ({ params }) => {
            const execution = await getExecutionHistoryRow(params.id);
            return execution ? Response.json({ execution }) : refuse(404, "Execution not found");
        },
    });

    /** What needs a look in the runs and the notifications, for the dots of the History tabs. */
    apiRoute(app, {
        method: "GET",
        url: "/api/history/attention",
        requires: PERMISSIONS.HISTORY.READ,
        failure: "What needs a look could not be loaded.",
        handler: async () => Response.json({ success: true, data: await getHistoryAttention() }),
    });

    /**
     * One page of the runs of the History page, with the counts beside every filter, the options of
     * the Job and Started by filters and the numbers above the list. Filters may repeat to match any
     * of their values: `type`, `status`, `job` (a job id), `by` (schedule, manual:<person>,
     * api:<key name> or none) and in All tenants `tenant` (a tenant id).
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/history/runs",
        requires: PERMISSIONS.HISTORY.READ,
        query: RunsQuery,
        invalid: INVALID,
        failure: "The runs could not be loaded.",
        handler: async ({ ctx, query: { page, pageSize, type, status, job, by, search, tenant } }) => {
            const query = {
                page, pageSize, types: type, statuses: status, jobIds: job, starters: by, search,
                // The Tenant filter of All tenants. Inside a tenant every run is of that tenant anyway.
                ...(ctx.allTenants && tenant.length > 0 ? { tenantIds: tenant } : {}),
            };
            const [list, facets, options, stats] = await Promise.all([
                listRuns(query),
                // All tenants counts the runs of each tenant for its Tenant filter.
                getRunFacets(query, ctx.allTenants),
                cached("history-run-options", OPTIONS_TTL_MS, getRunOptions),
                getRunStats(),
            ]);
            const data: RunPage = { rows: list.rows, total: list.total, facets, jobs: options.jobs, starters: options.starters, stats };
            return Response.json({ success: true, data });
        },
    });

    /**
     * One run for its page: the steps with their lines and usual times, what to look at, its copies,
     * the notifications it sent, the runs of the same job around it and who waits for it. The page
     * asks again every few seconds while the run is live. `row=1` returns only its row, without the log.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/history/runs/:id",
        requires: PERMISSIONS.HISTORY.READ,
        query: z.object({ row: z.string().optional() }),
        failure: "The run could not be loaded.",
        handler: async ({ params, query }) => {
            const data = query.row === "1" ? await getRunRow(params.id) : await getRunDetail(params.id);
            return data ? Response.json({ success: true, data }) : refuse(404, "This run could not be found. Data retention may have removed it.");
        },
    });
}
