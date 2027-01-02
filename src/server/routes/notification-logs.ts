import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { logViewOf } from "@/services/audit/log-reach";
import {
    getNotificationFilterOptions, getNotificationLogById, getNotificationLogFacets, getNotificationLogs, getNotificationStats,
} from "@/services/notifications/notification-log-service";
import { apiRoute, refuse } from "../api-route";

/** Every filter may repeat to match any of its values. */
const ListQuery = z.object({
    page: z.coerce.number().int().catch(1),
    pageSize: z.coerce.number().int().catch(50),
    adapterId: z.array(z.string()),
    channel: z.array(z.string()),
    eventType: z.array(z.string()),
    status: z.array(z.string()),
    executionId: z.string().optional(),
    search: z.string().transform((text) => text.slice(0, 200)).optional(),
    /** The tenants of the Tenant filter of All tenants. */
    tenant: z.array(z.string().min(1).max(200)).max(500),
    facets: z.string().optional(),
    stats: z.string().optional(),
});

/** The notifications DBackup sent, which the page History reads. */
export function notificationLogRoutes(app: FastifyInstance): void {
    apiRoute(app, {
        method: "GET",
        url: "/api/notification-logs",
        requires: PERMISSIONS.HISTORY.READ,
        query: ListQuery,
        invalid: "Invalid query parameters",
        failure: "Failed to fetch notification logs",
        handler: async ({ ctx, query: { channel, tenant, facets: withFacets, stats: withStats, ...filters } }) => {
            // The Tenant filter of All tenants. Inside a tenant every entry is of that tenant anyway.
            const query = { ...filters, channelName: channel, ...(ctx.allTenants && tenant.length > 0 ? { tenantId: tenant } : {}) };
            // In the log of the home tenant someone of a platform group of some tenants sees no message
            // about the records of another tenant.
            const view = await logViewOf(ctx);
            const [result, facets, stats, options] = await Promise.all([
                getNotificationLogs(query, view),
                // All tenants counts the entries of each tenant for its Tenant filter.
                withFacets === "true" ? getNotificationLogFacets(query, ctx.allTenants, view) : undefined,
                // The History page also asks for the numbers above the list and the options of its filters.
                withStats === "true" ? getNotificationStats(new Date(), view) : undefined,
                withStats === "true" ? getNotificationFilterOptions(view) : undefined,
            ]);
            return Response.json({ ...result, ...(facets ? { facets } : {}), ...(stats ? { stats, options } : {}) });
        },
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/notification-logs/:id",
        requires: PERMISSIONS.HISTORY.READ,
        failure: "Failed to fetch notification log",
        handler: async ({ ctx, params }) => {
            const entry = await getNotificationLogById(params.id, await logViewOf(ctx));
            return entry ? Response.json(entry) : refuse(404, "Notification log not found");
        },
    });
}
