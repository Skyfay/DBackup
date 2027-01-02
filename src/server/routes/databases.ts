import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { checkPermissionWithContext, hasPermissionWithContext, tenantOf } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { auditService } from "@/services/audit-service";
import { databaseExplorerService } from "@/services/databases/database-explorer-service";
import { DATABASE_SORTS } from "@/services/databases/database-explorer-types";
import { DATABASE_MAX_PAGE_SIZE } from "@/services/databases/database-list-model";
import { databaseListService } from "@/services/databases/database-list-service";
import { listDatabasePage } from "@/services/databases/database-page-service";
import { serverExplorerService } from "@/services/databases/server-explorer-service";
import { apiRoute, refuse } from "../api-route";

registerAdapters();

const SERVER_GONE = "Server not found";

const ListQuery = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(DATABASE_MAX_PAGE_SIZE).default(25),
    sort: z.enum(DATABASE_SORTS).default("size"),
    order: z.enum(["asc", "desc"]).default("desc"),
    search: z.string().max(200).optional(),
    server: z.array(z.string().min(1).max(200)).max(1000),
    engine: z.array(z.string().min(1).max(100)).max(50),
    job: z.array(z.string().min(1).max(200)).max(1000),
    state: z.array(z.enum(["backed-up", "no-job", "never", "unread"])).max(4),
    tenant: z.array(z.string().min(1).max(200)).max(500),
});

/** The Database Explorer: the databases, their runs and their servers. */
export function databaseRoutes(app: FastifyInstance): void {
    /**
     * Every database of every database connection as DBackup last read them. The jobs that back each
     * up and its last backup come along for a viewer who may see jobs.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/databases",
        requires: PERMISSIONS.SOURCES.VIEW,
        failure: "Failed to load the databases",
        handler: async ({ ctx }) => Response.json({ success: true, data: await databaseExplorerService.getOverview({ withJobs: hasPermissionWithContext(ctx, PERMISSIONS.JOBS.READ) }) }),
    });

    /**
     * One page of the databases, biggest first unless `sort` and `order` say otherwise, with how many
     * each value of a filter leaves, the numbers of every database and every server for the filters.
     * Filters may repeat to match any of their values: `server` (a connection id), `engine` (like
     * `postgres`), `job` (a job id, `none` for the databases in no job), `state` and in All tenants
     * `tenant`. The jobs, the Job filter and the last backups only for a viewer who may see jobs.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/databases/list",
        requires: PERMISSIONS.SOURCES.VIEW,
        query: ListQuery,
        invalid: "Invalid query parameters",
        failure: "Failed to load the databases",
        handler: async ({ ctx, query }) => {
            const data = await listDatabasePage({
                page: query.page,
                pageSize: query.pageSize,
                sort: query.sort,
                desc: query.order === "desc",
                search: query.search,
                serverIds: query.server,
                engines: query.engine,
                jobIds: query.job,
                states: query.state,
                // The Tenant filter of All tenants. Inside a tenant every database is of that tenant anyway.
                tenantIds: ctx.allTenants ? query.tenant : [],
            }, { withJobs: hasPermissionWithContext(ctx, PERMISSIONS.JOBS.READ), byTenant: ctx.allTenants });
            return Response.json({ success: true, data });
        },
    });

    /**
     * Reads the databases of the given connections, or of all of them, from the servers now instead
     * of waiting for the hourly read, then answers like `GET /api/databases`.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/databases/read",
        requires: PERMISSIONS.SOURCES.VIEW,
        // A request without a body reads all of them.
        body: z.object({ serverIds: z.array(z.string().min(1)).max(500).optional() }).default({}),
        invalid: "Invalid request body",
        failure: "Failed to read the databases",
        handler: async ({ ctx, body: { serverIds } }) => {
            // A read connects to the servers and writes their lists, so All tenants, which only reads,
            // would dial the servers of every tenant at once.
            tenantOf(ctx);
            const read = await databaseListService.readSources(serverIds);
            // Written once the read ran, naming the source when it was one, else how many it read.
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.SOURCE, {
                action: "databases_read",
                ...(read.length === 1 ? { name: read[0] } : {}),
                count: read.length,
                ...(serverIds ? {} : { all: true }),
            }, read.length === 1 && serverIds?.length === 1 ? serverIds[0] : undefined);
            return Response.json({ success: true, data: await databaseExplorerService.getOverview({ withJobs: hasPermissionWithContext(ctx, PERMISSIONS.JOBS.READ) }) });
        },
    });

    /**
     * `?from=...&until=...[&errors=1]`: the runs of the jobs that back up databases between two times,
     * the version changes of the servers then, and the runs the schedules plan until `until`. For the
     * timeline and the panel of a day, which asks for the error of each failed run.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/databases/runs",
        requires: PERMISSIONS.SOURCES.VIEW,
        query: z.object({ from: z.coerce.date(), until: z.coerce.date(), errors: z.literal("1").optional() })
            .refine((query) => query.from <= query.until, { message: "from must not be after until" }),
        invalid: "Invalid time span",
        failure: "Failed to load the runs",
        handler: async ({ ctx, query }) => {
            checkPermissionWithContext(ctx, PERMISSIONS.JOBS.READ);
            return Response.json({ success: true, data: await databaseExplorerService.getRuns(query.from, query.until, new Date(), { withErrors: query.errors === "1" }) });
        },
    });

    /**
     * Every database server for the Servers tab: where it runs, how fast it answers and how many
     * version changes the last 30 days brought. Its kept backups and whether it is too old for the
     * newest backups of its engine come along for a viewer who may see backups.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/databases/servers",
        requires: PERMISSIONS.SOURCES.VIEW,
        failure: "Failed to load the servers",
        handler: async ({ ctx }) => Response.json({ success: true, data: await serverExplorerService.getServers({ withBackups: hasPermissionWithContext(ctx, PERMISSIONS.STORAGE.READ) }) }),
    });

    /** One database server for its page, with the share of its health checks of the last 30 days that passed. */
    apiRoute(app, {
        method: "GET",
        url: "/api/databases/servers/:id",
        requires: PERMISSIONS.SOURCES.VIEW,
        failure: "Failed to load the server",
        handler: async ({ ctx, params }) => {
            const data = await serverExplorerService.getServer(params.id, { withBackups: hasPermissionWithContext(ctx, PERMISSIONS.STORAGE.READ) });
            return data ? Response.json({ success: true, data }) : refuse(404, SERVER_GONE);
        },
    });

    /**
     * One page of the versions a database server ran, newest first: when each came and from which,
     * and the backups made while it ran, with how many are still kept. The backups made need the
     * permission to see jobs, the kept ones the one to see backups.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/databases/servers/:id/versions",
        requires: PERMISSIONS.SOURCES.VIEW,
        query: z.object({ page: z.coerce.number().int().min(1).default(1), size: z.coerce.number().int().min(1).max(50).default(5) }),
        invalid: "Invalid page",
        failure: "Failed to load the versions",
        handler: async ({ ctx, params, query }) => {
            const data = await serverExplorerService.getVersions(params.id, query.page, query.size, {
                withJobs: hasPermissionWithContext(ctx, PERMISSIONS.JOBS.READ),
                withBackups: hasPermissionWithContext(ctx, PERMISSIONS.STORAGE.READ),
            });
            return data ? Response.json({ success: true, data }) : refuse(404, SERVER_GONE);
        },
    });
}
