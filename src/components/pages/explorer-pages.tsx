"use client";

import { Suspense } from "react";
import { DatabaseExplorer } from "@/components/dashboard/explorer/database-explorer";
import { DatabasePage } from "@/components/dashboard/explorer/database-page";
import { ServerPage } from "@/components/dashboard/explorer/server-page";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { explorerDatabasePage, explorerPage, explorerServerPage } from "@/server/pages/explorer";
import { DatabaseLoading, ExplorerLoading, ServerLoading } from "./loading";

export function ExplorerPage() {
    return (
        <DashboardPage<typeof explorerPage> name="explorer" loading={<ExplorerLoading />}>
            {(props) => (
                <>
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Database Explorer</h1>
                    <Suspense>
                        <DatabaseExplorer {...props} />
                    </Suspense>
                </>
            )}
        </DashboardPage>
    );
}

export function ExplorerDatabasePage() {
    return (
        <DashboardPage<typeof explorerDatabasePage> name="explorer-database" loading={<DatabaseLoading />}>
            {(props) => (
                <>
                    {/* The head of the page names the database, the header bar the page. */}
                    <h1 className="sr-only">Database</h1>
                    <Suspense>
                        <DatabasePage {...props} />
                    </Suspense>
                </>
            )}
        </DashboardPage>
    );
}

export function ExplorerServerPage() {
    return (
        <DashboardPage<typeof explorerServerPage> name="explorer-server" loading={<ServerLoading />}>
            {(props) => (
                <>
                    {/* The head of the page names the server, the header bar the page. */}
                    <h1 className="sr-only">Server</h1>
                    <Suspense>
                        <ServerPage {...props} />
                    </Suspense>
                </>
            )}
        </DashboardPage>
    );
}
