/**
 * The pages by their address. Every page is a file of its own in the build, loaded when it opens or
 * ahead of that while nothing else happens, so a click shows it at once.
 */

import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, redirect, type AsyncRouteComponent } from "@tanstack/react-router";
import { AppError, DashboardError, NotFound } from "@/components/pages/error-pages";
import * as loading from "@/components/pages/loading";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { movedPage, type DashboardPath } from "@/lib/core/pages";
import type { invitationPage } from "@/server/pages/invitation";
import type { loginPage } from "@/server/pages/login";
import type { dashboardShell } from "@/server/pages/shell";
import { parseQuery, queryOf } from "./navigation";
import { readFirst, type PageProps, type Sent } from "./pages";
import { QueryProvider } from "./query-provider";

const root = createRootRoute({
    // A link within DBackup may still name an address a page had before, like one of a notification.
    beforeLoad: ({ location }) => {
        const moved = movedPage(location.pathname, queryOf(location.search));
        if (moved) throw redirect({ href: moved.to, replace: true });
    },
    component: () => (
        <ThemeProvider>
            <QueryProvider><Outlet /></QueryProvider>
            <Toaster />
        </ThemeProvider>
    ),
    errorComponent: AppError,
    notFoundComponent: NotFound,
});

/** What a page outside the dashboard shows, or the frame around those in it, read before it opens together with its code. */
async function open<Props>(name: string, query: string, component: { preload?: () => Promise<unknown> | undefined }): Promise<Props> {
    const [answer] = await Promise.all([readFirst<Props>(name, query), component.preload?.()]);
    if (!answer.props) throw redirect({ href: answer.goTo ?? "/", replace: true });
    return answer.props;
}

/** One parameter of the address, as the query a page asks the server with. */
function only(name: string, search: unknown): string {
    const value = new URLSearchParams(queryOf(search)).get(name);
    return value ? `${name}=${encodeURIComponent(value)}` : "";
}

const LoginPage = lazyRouteComponent(() => import("@/components/pages/login-page"), "LoginPage");
const login = createRoute({
    getParentRoute: () => root,
    path: "/",
    loaderDeps: ({ search }) => ({ query: only("next", search) }),
    loader: ({ deps }) => open<PageProps<typeof loginPage>>("login", deps.query, LoginPage),
    component: () => <LoginPage initial={login.useLoaderData()} />,
});

const InvitationPage = lazyRouteComponent(() => import("@/components/pages/invitation-page"), "InvitationPage");
const invite = createRoute({
    getParentRoute: () => root,
    path: "/invite",
    loaderDeps: ({ search }) => ({ query: only("token", search) }),
    loader: ({ deps }) => open<PageProps<typeof invitationPage>>("invitation", deps.query, InvitationPage),
    component: () => <InvitationPage initial={invite.useLoaderData()} />,
});

const apiDocs = createRoute({
    getParentRoute: () => root,
    path: "/docs/api",
    component: lazyRouteComponent(() => import("@/components/pages/api-docs-page"), "ApiDocsPage"),
});

const DashboardShell = lazyRouteComponent(() => import("@/components/layout/dashboard-shell"), "DashboardShell");
const dashboard = createRoute({
    getParentRoute: () => root,
    path: "/dashboard",
    // Read once. From then on the frame keeps itself up to date.
    loader: () => open<Sent<Awaited<ReturnType<typeof dashboardShell>>>>("shell", "", DashboardShell),
    component: () => <DashboardShell initial={dashboard.useLoaderData()}><Outlet /></DashboardShell>,
});

type Page = AsyncRouteComponent<unknown>;

/** The pages of the dashboard, each with its shape for the moment its code is still loading. */
const PAGES: Record<DashboardPath, { page: Page; shape: () => React.JSX.Element }> = {
    "/dashboard": { page: lazyRouteComponent(() => import("@/components/pages/overview-page"), "OverviewPage"), shape: loading.OverviewLoading },
    "/dashboard/backups": { page: lazyRouteComponent(() => import("@/components/pages/backups-page"), "BackupsPage"), shape: loading.BackupsLoading },
    "/dashboard/backups/restore": { page: lazyRouteComponent(() => import("@/components/pages/restore-page"), "RestorePage"), shape: loading.RestoreLoading },
    "/dashboard/connections": { page: lazyRouteComponent(() => import("@/components/pages/connections-page"), "ConnectionsPage"), shape: loading.ConnectionsLoading },
    "/dashboard/explorer": { page: lazyRouteComponent(() => import("@/components/pages/explorer-pages"), "ExplorerPage"), shape: loading.ExplorerLoading },
    "/dashboard/explorer/database": { page: lazyRouteComponent(() => import("@/components/pages/explorer-pages"), "ExplorerDatabasePage"), shape: loading.DatabaseLoading },
    "/dashboard/explorer/server": { page: lazyRouteComponent(() => import("@/components/pages/explorer-pages"), "ExplorerServerPage"), shape: loading.ServerLoading },
    "/dashboard/history": { page: lazyRouteComponent(() => import("@/components/pages/history-pages"), "HistoryPage"), shape: loading.HistoryLoading },
    "/dashboard/history/run": { page: lazyRouteComponent(() => import("@/components/pages/history-pages"), "HistoryRunPage"), shape: loading.RunLoading },
    "/dashboard/jobs": { page: lazyRouteComponent(() => import("@/components/pages/jobs-page"), "JobsPage"), shape: loading.JobsLoading },
    "/dashboard/platform/settings": { page: lazyRouteComponent(() => import("@/components/pages/settings-pages"), "PlatformSettingsPage"), shape: loading.SettingsLoading },
    "/dashboard/platform/tenants": { page: lazyRouteComponent(() => import("@/components/pages/platform-pages"), "TenantsPage"), shape: loading.TenantsLoading },
    "/dashboard/platform/users": { page: lazyRouteComponent(() => import("@/components/pages/platform-pages"), "PlatformUsersPage"), shape: loading.PlatformUsersLoading },
    "/dashboard/profile": { page: lazyRouteComponent(() => import("@/components/pages/profile-page"), "ProfilePage"), shape: loading.ProfileLoading },
    "/dashboard/settings": { page: lazyRouteComponent(() => import("@/components/pages/settings-pages"), "SettingsPage"), shape: loading.SettingsLoading },
    "/dashboard/setup": { page: lazyRouteComponent(() => import("@/components/pages/setup-page"), "SetupPage"), shape: loading.SetupLoading },
    "/dashboard/templates": { page: lazyRouteComponent(() => import("@/components/pages/templates-page"), "TemplatesPage"), shape: loading.TemplatesLoading },
    "/dashboard/users": { page: lazyRouteComponent(() => import("@/components/pages/users-page"), "UsersPage"), shape: loading.UsersLoading },
    "/dashboard/vault": { page: lazyRouteComponent(() => import("@/components/pages/vault-page"), "VaultPage"), shape: loading.VaultLoading },
};

const pages = Object.entries(PAGES).map(([address, { page, shape }]) => createRoute({
    getParentRoute: () => dashboard,
    path: address.slice("/dashboard".length) || "/",
    component: page,
    pendingComponent: shape,
    errorComponent: DashboardError,
}));

/** Loads the code of the other pages once the first one is done, one after the other. */
function loadAhead(): void {
    const load = async () => {
        for (const { page } of Object.values(PAGES)) await page.preload?.();
    };
    if ("requestIdleCallback" in window) window.requestIdleCallback(() => void load());
    else setTimeout(() => void load(), 1000);
}

export function createAppRouter() {
    const router = createRouter({
        routeTree: root.addChildren([login, invite, apiDocs, dashboard.addChildren(pages)]),
        parseSearch: parseQuery,
        stringifySearch: (search) => {
            const query = queryOf(search);
            return query ? `?${query}` : "";
        },
        // An address no page has is answered without the frame, also one below the dashboard.
        notFoundMode: "root",
        // What a loader read counts while its page is open, and not for the next time it opens.
        defaultStaleTime: Infinity,
        defaultGcTime: 0,
        // A page whose code is not there yet shows its shape after a moment, and no longer than it takes.
        defaultPendingMs: 100,
        defaultPendingMinMs: 0,
    });
    const stop = router.subscribe("onRendered", ({ toLocation }) => {
        if (!toLocation.pathname.startsWith("/dashboard")) return;
        stop();
        loadAhead();
    });
    return router;
}
