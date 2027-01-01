import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { getCalendarData, getCalendarDataForYear, getDashboardStats, getStorageVolumeCacheAge } from "@/services/dashboard-service";
import { apiRoute } from "../api-route";

/** What the Overview shows, also for homepage widgets and monitoring. */
export function dashboardRoutes(app: FastifyInstance): void {
    /** The runs of each day, of a calendar year or without one of the last 12 months. */
    apiRoute(app, {
        method: "GET",
        url: "/api/dashboard/calendar",
        requires: PERMISSIONS.HISTORY.READ,
        query: z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }),
        invalid: "Invalid year",
        failure: "Failed to fetch calendar data",
        handler: async ({ query: { year } }) => Response.json({ success: true, data: year ? await getCalendarDataForYear(year) : await getCalendarData(12) }),
    });

    /**
     * The figures of the cards. Guarded by its own right rather than by the one of the jobs, the
     * history or the storage, so a key handed to a widget only ever sees totals and lists nothing.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/dashboard/stats",
        requires: PERMISSIONS.DASHBOARD.READ,
        failure: "Failed to fetch dashboard stats",
        handler: async () => {
            // One after the other on purpose. On a cold cache the stats fill it, and the time read
            // afterwards has to describe that refresh.
            const stats = await getDashboardStats();
            return Response.json({ success: true, data: { ...stats, storageUpdatedAt: await getStorageVolumeCacheAge() } });
        },
    });
}
