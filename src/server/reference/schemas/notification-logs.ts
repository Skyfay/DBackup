import { z } from "zod";

import { moment, object } from "../describe";

export const NotificationLog = object({
    id: z.string(),
    adapterId: z.string().describe("Notification adapter type (discord, email, etc.)"),
    channelId: z.string().nullable().describe("The channel it went to, null once that channel is deleted"),
    channelName: z.string().describe("The name of the channel when it was sent"),
    eventType: z.string(),
    status: z.enum(["Success", "Failed"]),
    title: z.string(),
    message: z.string(),
    fields: z.string().nullable().describe("JSON array of `{ name, value, inline? }`"),
    color: z.string().nullable(),
    renderedHtml: z.string().nullable().describe("The mail as it was sent, email only"),
    renderedPayload: z.string().nullable().describe("JSON of the message as the adapter sent it, like a Discord embed"),
    error: z.string().nullable(),
    executionId: z.string().nullable().describe("The run that sent it"),
    sentAt: moment(),
    tenantId: z.string(),
}).meta({ id: "NotificationLog" });

export const NotificationStats = object({
    sent: z.int(),
    failed: z.int(),
    lastFailed: object({ channelName: z.string(), at: moment() }).nullable(),
    channels: z.array(z.string()).describe("The channels that sent something, the busiest first"),
    events: z.int().describe("How many kinds of event were sent"),
}).meta({ id: "NotificationStats", description: "Only with `stats=true`. The notifications of the last 30 days." });
