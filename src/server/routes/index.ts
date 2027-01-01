import type { FastifyInstance } from "fastify";

import { addRequestScope } from "../hooks/request-scope";
import { leaveBodyUnread } from "../web";
import { auditRoutes } from "./audit";
import { authRoutes } from "./auth";
import { cloudDriveRoutes } from "./cloud-drives";
import { connectionFormRoutes } from "./connection-forms";
import { connectionReadRoutes } from "./connection-reads";
import { connectionSharingRoutes } from "./connection-sharing";
import { connectionRoutes } from "./connections";
import { credentialRoutes } from "./credentials";
import { dashboardRoutes } from "./dashboard";
import { databaseBrowserRoutes } from "./database-browser";
import { databaseRoutes } from "./databases";
import { executionRoutes } from "./executions";
import { generalRoutes } from "./general";
import { healthRoute } from "./health";
import { historyRoutes } from "./history";
import { jobRunRoutes } from "./job-runs";
import { jobRoutes } from "./jobs";
import { notificationLogRoutes } from "./notification-logs";
import { peopleRoutes } from "./people";
import { pictureRoutes } from "./pictures";
import { platformRoutes } from "./platform";
import { sshTestRoutes } from "./ssh-test";
import { templateRoutes } from "./templates";
import { tenantPeopleRoutes } from "./tenant-people";
import { tenantRoutes } from "./tenants";
import { vaultRoutes } from "./vault";

/** Every route this server answers itself. What is not here goes to Next.js, see `next-scope.ts`. */
export function serverRoutes(app: FastifyInstance): void {
    app.register(async (scope) => {
        addRequestScope(scope);
        // The routes read a body themselves, whatever content type it was sent with.
        leaveBodyUnread(scope);
        for (const routes of [
            healthRoute, authRoutes, auditRoutes, cloudDriveRoutes, connectionFormRoutes, connectionReadRoutes,
            connectionRoutes, connectionSharingRoutes, credentialRoutes, dashboardRoutes, databaseBrowserRoutes, databaseRoutes,
            executionRoutes, generalRoutes, historyRoutes, jobRoutes, jobRunRoutes, notificationLogRoutes,
            peopleRoutes, pictureRoutes, platformRoutes, sshTestRoutes, templateRoutes, tenantPeopleRoutes, tenantRoutes,
            vaultRoutes,
        ]) routes(scope);
    });
}
