import type { FastifyInstance } from "fastify";

import { addRequestScope } from "../hooks/request-scope";
import { leaveBodyUnread } from "../web";
import { auditRoutes } from "./audit";
import { authRoutes } from "./auth";
import { healthRoute } from "./health";
import { notificationLogRoutes } from "./notification-logs";

/** Every route this server answers itself. What is not here goes to Next.js, see `next-scope.ts`. */
export function serverRoutes(app: FastifyInstance): void {
    app.register(async (scope) => {
        addRequestScope(scope);
        // The routes read a body themselves, whatever content type it was sent with.
        leaveBodyUnread(scope);
        for (const routes of [healthRoute, authRoutes, auditRoutes, notificationLogRoutes]) routes(scope);
    });
}
