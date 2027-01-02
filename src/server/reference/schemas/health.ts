import { z } from "zod";

import { moment, object } from "../describe";

export const HealthResponse = object({
    status: z.enum(["healthy", "unhealthy"]),
    uptime: z.int().optional().describe("Uptime in seconds, only while healthy"),
    timestamp: moment(),
    database: z.enum(["connected", "disconnected"]),
    memory: object({
        rss: z.int().describe("Resident Set Size in MB"),
        heapUsed: z.int().describe("Heap used in MB"),
        heapTotal: z.int().describe("Total heap in MB"),
    }).optional().describe("Only while healthy"),
    responseTime: z.int().describe("Response time in ms"),
}).meta({ id: "HealthResponse" });
