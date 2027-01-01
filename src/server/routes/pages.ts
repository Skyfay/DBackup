import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { apiRoute } from "../api-route";
import { backupsPage, restorePage } from "../pages/backups";
import { connectionsPage } from "../pages/connections";
import { explorerDatabasePage, explorerPage, explorerServerPage } from "../pages/explorer";
import { historyPage } from "../pages/history";
import { invitationPage } from "../pages/invitation";
import { jobsPage } from "../pages/jobs";
import { loginPage } from "../pages/login";
import { overviewPage } from "../pages/overview";
import { pageHandler } from "../pages/page-answer";
import { platformUsersPage, tenantsPage } from "../pages/platform";
import { profilePage } from "../pages/profile";
import { platformSettingsPage, tenantSettingsPage } from "../pages/settings";
import { setupPage } from "../pages/setup";
import { dashboardShell } from "../pages/shell";
import { templatesPage } from "../pages/templates";
import { usersPage } from "../pages/users";
import { vaultPage } from "../pages/vault";

const FAILURE = "The page could not be loaded";

/**
 * What the pages show, one route each, and the frame around those of the dashboard. They belong to
 * the pages like the actions do, so they are no part of the public API, and what needs a login
 * refuses an API key.
 */
export function pageRoutes(app: FastifyInstance): void {
    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/login",
        open: "the login page, before anyone signs in",
        query: z.object({ next: z.string().optional() }),
        failure: FAILURE,
        handler: async ({ query }) => Response.json({ success: true, data: await loginPage(query) }),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/invitation",
        open: "the link of an invitation is the right to see what it is for",
        query: z.object({ token: z.string().optional() }),
        failure: FAILURE,
        handler: async ({ query }) => Response.json({ success: true, data: await invitationPage(query) }),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/shell",
        signedIn: "the frame of every page, with the tenants the person may open",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(async (viewer) => ({ props: await dashboardShell(viewer) }), { withoutTenant: true }),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/overview",
        signedIn: "shows each part by the rights of the person, and says so to someone who works in no tenant",
        sessionOnly: true,
        query: z.object({ from: z.string().optional() }),
        failure: FAILURE,
        handler: pageHandler(overviewPage, { withoutTenant: true }),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/jobs",
        requires: PERMISSIONS.JOBS.READ,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(jobsPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/connections",
        signedIn: "shows each list by the right to its kind",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(connectionsPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/backups",
        signedIn: "says on the page that the right to read backups is missing",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(backupsPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/restore",
        signedIn: "leads back to the backups without the right, and All tenants restores nothing",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(restorePage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/explorer",
        requires: PERMISSIONS.SOURCES.VIEW,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(explorerPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/explorer-database",
        requires: PERMISSIONS.SOURCES.VIEW,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(explorerDatabasePage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/explorer-server",
        requires: PERMISSIONS.SOURCES.VIEW,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(explorerServerPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/history",
        requires: PERMISSIONS.HISTORY.READ,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(historyPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/setup",
        signedIn: "needs the rights to create every required part, which All tenants asks for in the tenant picked",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(setupPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/templates",
        requires: PERMISSIONS.TEMPLATES.READ,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(templatesPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/vault",
        requires: PERMISSIONS.VAULT.READ,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(vaultPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/users",
        signedIn: "shows each tab by its right, and leads to the Overview without any of them",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(usersPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/profile",
        signedIn: "the own profile",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(profilePage, { withoutTenant: true }),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/settings",
        signedIn: "checks the right in the tenant, which All tenants asks for first",
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(tenantSettingsPage),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/platform-settings",
        requires: PERMISSIONS.SETTINGS.READ,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(platformSettingsPage, { withoutTenant: true }),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/platform-tenants",
        requires: PERMISSIONS.PLATFORM.TENANTS_READ,
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(tenantsPage, { withoutTenant: true }),
    });

    apiRoute(app, {
        method: "GET",
        url: "/api/app/pages/platform-users",
        requires: [PERMISSIONS.PLATFORM.ACCOUNTS_READ, PERMISSIONS.PLATFORM.SIGN_IN_READ, PERMISSIONS.SETTINGS.READ],
        sessionOnly: true,
        failure: FAILURE,
        handler: pageHandler(platformUsersPage, { withoutTenant: true }),
    });
}
