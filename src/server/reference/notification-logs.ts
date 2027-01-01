import { z } from "zod";

import { object, type RouteNotes } from "./describe";
import { NotificationLog, NotificationStats } from "./schemas/notification-logs";

export const notificationLogsNotes = {
    "GET /notification-logs": {
        tag: "History",
        id: "listNotificationLogs",
        title: "List Notification Logs",
        text: "Paginated list of all sent notifications with optional filters. Every filter may repeat to match any of its values.",
        query: {
            pageSize: { maximum: 100 },
            adapterId: "Filter by notification adapter type",
            channel: "Filter by the name of the channel",
            eventType: "Filter by event type",
            status: { items: { type: "string", enum: ["Success", "Failed"] } },
            executionId: "Only the notifications of one run",
            search: { description: "Finds the title", maxLength: 200 },
            facets: { description: "Adds `facets`, the count of every value of each filter under the other filters", default: false },
            stats: { description: "Adds `stats`, the numbers of the last 30 days, and `options`, the channels and events to filter by", default: false },
            tenant: "Filter by tenant id, for a session in All tenants",
        },
        answers: {
            200: { text: "Notification logs", schema: object({
                data: z.array(NotificationLog),
                total: z.int(),
                page: z.int(),
                pageSize: z.int(),
                facets: object({
                    adapterId: z.record(z.string(), z.int()),
                    status: z.record(z.string(), z.int()),
                    channelName: z.record(z.string(), z.int()),
                    eventType: z.record(z.string(), z.int()),
                    tenantId: z.record(z.string(), z.int()).optional().describe("The entries of each tenant, only in All tenants, where the log holds every tenant."),
                }).optional().describe("Only with `facets=true`. Per value of each filter, how many entries the other filters leave."),
                stats: NotificationStats.optional(),
                options: object({
                    channels: z.array(object({ name: z.string(), adapterId: z.string() })),
                    events: z.array(z.string()),
                }).optional().describe("Only with `stats=true`."),
            }) },
        },
    },

    "GET /notification-logs/:id": {
        tag: "History",
        id: "getNotificationLog",
        title: "Get Notification Log",
        text: "Returns a single notification log entry with full payload.",
        answers: {
            200: { text: "Notification log entry", schema: NotificationLog },
            404: true,
        },
    },
} satisfies RouteNotes;
