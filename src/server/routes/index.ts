import type { FastifyInstance } from "fastify";

import { addRequestScope } from "../hooks/request-scope";
import { answerHead, leaveBodyUnread } from "../web";
import { actionRoutes } from "./actions";
import { auditRoutes } from "./audit";
import { authRoutes } from "./auth";
import { backupDownloadRoutes } from "./backup-downloads";
import { backupFileRoutes } from "./backup-files";
import { backupRoutes } from "./backups";
import { cloudDriveRoutes } from "./cloud-drives";
import { configRestoreRoutes } from "./config-restore";
import { connectionFormRoutes } from "./connection-forms";
import { connectionReadRoutes } from "./connection-reads";
import { connectionSharingRoutes } from "./connection-sharing";
import { connectionRoutes } from "./connections";
import { credentialRoutes } from "./credentials";
import { dashboardRoutes } from "./dashboard";
import { databaseBrowserRoutes } from "./database-browser";
import { databaseRoutes } from "./databases";
import { downloadLinkRoutes } from "./download-links";
import { executionRoutes } from "./executions";
import { folderRoutes } from "./folders";
import { generalRoutes } from "./general";
import { healthRoute } from "./health";
import { historyRoutes } from "./history";
import { jobRunRoutes } from "./job-runs";
import { jobRoutes } from "./jobs";
import { notificationLogRoutes } from "./notification-logs";
import { peopleRoutes } from "./people";
import { pageRoutes } from "./pages";
import { pictureRoutes } from "./pictures";
import { platformRoutes } from "./platform";
import { restoreRoutes } from "./restores";
import { settingsRoutes } from "./settings";
import { sshTestRoutes } from "./ssh-test";
import { ssoReturnRoutes } from "./sso-returns";
import { templateRoutes } from "./templates";
import { tenantPeopleRoutes } from "./tenant-people";
import { tenantRoutes } from "./tenants";
import { vaultRoutes } from "./vault";

/** Every route of the API and the actions of the pages. The pages themselves go to Next.js, see `next-scope.ts`. */
export function serverRoutes(app: FastifyInstance): void {
    app.register(async (scope) => {
        addRequestScope(scope);
        // The routes read a body themselves, whatever content type it was sent with.
        leaveBodyUnread(scope);
        answerHead(scope);
        for (const routes of [
            healthRoute, authRoutes, actionRoutes, auditRoutes, backupDownloadRoutes, backupFileRoutes, backupRoutes,
            cloudDriveRoutes, configRestoreRoutes, connectionFormRoutes, connectionReadRoutes, connectionRoutes, connectionSharingRoutes,
            credentialRoutes, dashboardRoutes, databaseBrowserRoutes, databaseRoutes, downloadLinkRoutes, executionRoutes,
            folderRoutes, generalRoutes, historyRoutes, jobRoutes, jobRunRoutes, notificationLogRoutes,
            pageRoutes, peopleRoutes, pictureRoutes, platformRoutes, restoreRoutes, settingsRoutes, sshTestRoutes,
            ssoReturnRoutes, templateRoutes, tenantPeopleRoutes, tenantRoutes, vaultRoutes,
        ]) routes(scope);
    });
}
