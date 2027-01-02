import type { FastifyInstance } from "fastify";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { auditService } from "@/services/audit-service";
import { getAuditEntryDetails } from "@/services/audit/audit-details";
import { auditCsv } from "@/services/audit/audit-export";
import { getAuditFacets, getAuditStats, getAuditWhoOptions, listAudit } from "@/services/audit/audit-list-service";
import { AuditFilterSchema, AuditQuerySchema, auditFilterOf, timeZoneOr } from "@/services/audit/audit-params";
import { getAuditTimeline, validRange } from "@/services/audit/audit-timeline";
import type { AuditPage } from "@/services/audit/audit-types";
import { logViewOf } from "@/services/audit/log-reach";
import { cached } from "@/services/dashboard/cache";
import { apiRoute, refuse } from "../api-route";

const CACHE_MS = 30 * 1000;
const INVALID = "Invalid query parameters";

/** The audit log, which the page Audit log reads. */
export function auditRoutes(app: FastifyInstance): void {
    /**
     * One page of the log, newest first, with the counts beside every filter, the options of the
     * Who filter and the numbers of the last 30 days.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/audit",
        requires: PERMISSIONS.AUDIT.READ,
        query: AuditQuerySchema,
        invalid: INVALID,
        failure: "The audit log could not be loaded.",
        handler: async ({ ctx, query }) => {
            const filter = { ...auditFilterOf(query), page: query.page, pageSize: query.pageSize };
            // In the log of the home tenant someone of a platform group of some tenants sees the entries
            // of those tenants alone, so the caches are kept by what the reader sees.
            const view = await logViewOf(ctx);
            const [list, facets, who, stats] = await Promise.all([
                listAudit(filter, new Date(), view),
                // All tenants reads the log of every tenant and filters it by tenant.
                getAuditFacets(filter, new Date(), ctx.allTenants, view),
                cached(`audit-who:${view.key}`, CACHE_MS, () => getAuditWhoOptions(view)),
                cached(`audit-stats:${view.key}`, CACHE_MS, () => getAuditStats(new Date(), view)),
            ]);
            const data: AuditPage = { rows: list.rows, total: list.total, facets, who, stats };
            return Response.json({ success: true, data });
        },
    });

    /** The panel of one entry: what changed, the sign-in it came from and the entries around it. */
    apiRoute(app, {
        method: "GET",
        url: "/api/audit/:id",
        requires: PERMISSIONS.AUDIT.READ,
        failure: "The entry could not be loaded",
        handler: async ({ ctx, params }) => {
            const data = await getAuditEntryDetails(params.id, await logViewOf(ctx));
            return data ? Response.json({ success: true, data }) : refuse(404, "The entry is no longer in the audit log");
        },
    });

    /**
     * Who wrote how many entries on each day from `start` to `end` (`yyyy-MM-dd`, at most 93 days),
     * the days cut in the time zone `tz`, under the other filters of the list.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/audit/timeline",
        requires: PERMISSIONS.AUDIT.READ,
        query: AuditFilterSchema.extend({ start: AuditFilterSchema.shape.fromDay.unwrap(), end: AuditFilterSchema.shape.toDay.unwrap() }),
        invalid: INVALID,
        failure: "The timeline could not be loaded.",
        handler: async ({ ctx, query }) => {
            const { start, end } = query;
            if (!validRange(start, end)) return refuse(400, INVALID);
            const data = await getAuditTimeline(start, end, timeZoneOr(query.tz), auditFilterOf(query), new Date(), await logViewOf(ctx));
            return Response.json({ success: true, data });
        },
    });

    /**
     * The entries the filters of the list keep, as a CSV file. Exporting the log is written to the
     * log itself, with the filters it used.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/audit/export",
        requires: PERMISSIONS.AUDIT.READ,
        query: AuditFilterSchema,
        invalid: INVALID,
        failure: "The audit log could not be exported.",
        handler: async ({ ctx, query, request }) => {
            const { csv, count } = await auditCsv(auditFilterOf(query), new Date(), await logViewOf(ctx));
            const filter = new URL(request.url).searchParams.toString();
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.SYSTEM, { action: "audit_export", count, filter });
            const day = new Date().toISOString().slice(0, 10);
            return new Response(csv, {
                headers: {
                    "Content-Type": "text/csv; charset=utf-8",
                    "Content-Disposition": `attachment; filename="dbackup-audit-log-${day}.csv"`,
                    "Cache-Control": "no-store",
                },
            });
        },
    });
}
