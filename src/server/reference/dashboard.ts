import { z } from "zod";

import { found, moment, object, type RouteNotes } from "./describe";

export const dashboardNotes = {
    "GET /dashboard/calendar": {
        tag: "Dashboard",
        id: "getCalendarData",
        title: "Calendar Heatmap Data",
        text: `
            Returns per-day execution counts for the dashboard calendar heatmap. Without
            \`year\`, returns a rolling window of the last 12 months. With \`year\`, returns
            every day of that calendar year.
        `,
        query: {
            year: "Calendar year (omit for rolling last-12-months view)",
        },
        answers: {
            200: { text: "Calendar day data", schema: found(z.array(object({
                date: z.string(),
                total: z.int(),
                completed: z.int(),
                failed: z.int(),
                partial: z.int(),
            }))) },
            400: true,
        },
    },

    "GET /dashboard/stats": {
        tag: "Dashboard",
        id: "getDashboardStats",
        title: "Dashboard Statistics",
        text: `
            Returns the figures shown on the dashboard overview cards. Intended for homepage
            widgets and monitoring, so a key for this endpoint needs no access to jobs, history,
            or storage.

            \`totalSnapshots\` and \`totalStorageBytes\` come from the storage statistics cache, which
            is refreshed hourly by default and after backups, retention runs, and file deletions.
            \`storageUpdatedAt\` tells how old they are.
        `,
        answers: {
            200: { text: "Dashboard statistics", schema: found(object({
                totalJobs: z.int().meta({ description: "Configured backup jobs", example: 8 }),
                activeSchedules: z.int().meta({ description: "Enabled jobs with a schedule", example: 8 }),
                totalSnapshots: z.int().meta({ description: "Backup files across all destinations", example: 122 }),
                totalStorageBytes: z.int().meta({ description: "Size of all backup files across all destinations, in bytes", example: 55179592335 }),
                successRate30d: z.int().meta({ description: `
                    Percentage of successful executions in the last 30 days, counting only
                    successful and failed runs. \`100\` when there were none.
                `, example: 100 }),
                success24h: z.int().meta({ description: "Successful executions in the last 24 hours", example: 29 }),
                failed24h: z.int().meta({ description: "Failed executions in the last 24 hours", example: 0 }),
                storageUpdatedAt: moment().nullable().meta({ description: `
                    When the storage figures were last refreshed. \`null\` when no scan has
                    completed yet, in which case the figures are estimated from execution history.
                `, example: "2026-09-13T10:00:00.000Z" }),
            })) },
        },
    },
} satisfies RouteNotes;
