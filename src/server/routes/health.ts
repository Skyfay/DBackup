import type { FastifyInstance } from "fastify";

import { pingDatabase } from "@/services/system/database-service";

const MB = 1024 * 1024;

/**
 * The health check of the Docker image and of monitoring: 200 while the app and the database
 * answer, 503 otherwise. Public on purpose.
 */
export function healthRoute(app: FastifyInstance): void {
    app.get("/api/health", { config: { open: true } }, async (_request, reply) => {
        const start = Date.now();
        try {
            await pingDatabase();
            const memory = process.memoryUsage();
            return {
                status: "healthy",
                uptime: Math.floor(process.uptime()),
                timestamp: new Date().toISOString(),
                database: "connected",
                memory: {
                    rss: Math.round(memory.rss / MB),
                    heapUsed: Math.round(memory.heapUsed / MB),
                    heapTotal: Math.round(memory.heapTotal / MB),
                },
                responseTime: Date.now() - start,
            };
        } catch {
            return reply.code(503).send({
                status: "unhealthy",
                timestamp: new Date().toISOString(),
                database: "disconnected",
                responseTime: Date.now() - start,
            });
        }
    });
}
