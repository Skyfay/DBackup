import type { RouteNotes } from "./describe";
import { HealthResponse } from "./schemas/health";

export const healthNotes = {
    "GET /health": {
        tag: "Health",
        id: "healthCheck",
        title: "Health Check",
        text: `
            Public endpoint for monitoring and Docker \`HEALTHCHECK\`. No authentication required.

            Returns \`200\` if healthy, \`503\` if database is disconnected.
        `,
        answers: {
            200: { text: "Application is healthy", schema: HealthResponse },
            503: { text: "Application is unhealthy", schema: HealthResponse },
        },
    },
} satisfies RouteNotes;
