import type { FastifyInstance } from "fastify";

import { addRequestScope } from "../hooks/request-scope";
import { leaveBodyUnread } from "../web";
import { auditRoutes } from "./audit";
import { authRoutes } from "./auth";
import { dashboardRoutes } from "./dashboard";
import { executionRoutes } from "./executions";
import { healthRoute } from "./health";
import { historyRoutes } from "./history";
import { notificationLogRoutes } from "./notification-logs";
import { peopleRoutes } from "./people";
import { templateRoutes } from "./templates";
import { vaultRoutes } from "./vault";

/** Every route this server answers itself. What is not here goes to Next.js, see `next-scope.ts`. */
export function serverRoutes(app: FastifyInstance): void {
    app.register(async (scope) => {
        addRequestScope(scope);
        // The routes read a body themselves, whatever content type it was sent with.
        leaveBodyUnread(scope);
        for (const routes of [
            healthRoute, authRoutes, auditRoutes, dashboardRoutes, executionRoutes, historyRoutes,
            notificationLogRoutes, peopleRoutes, templateRoutes, vaultRoutes,
        ]) routes(scope);
    });
}
