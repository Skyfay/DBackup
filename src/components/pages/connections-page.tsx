"use client";

import { Suspense } from "react";
import { ConnectionSharingProvider } from "@/components/adapter/connection-sharing";
import { WithdrawnNotes } from "@/components/adapter/connection-withdrawn";
import { ConnectionsTabs } from "@/components/adapter/connections-tabs";
import { OAuthToastHandler } from "@/components/adapter/oauth-toast-handler";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { connectionsPage } from "@/server/pages/connections";
import { ConnectionsLoading } from "./loading";

/**
 * Everything DBackup connects to, in one place: databases, storage in either role, and
 * notification channels. Grouped by what an adapter *is* - the direction it is used in
 * belongs to the job, not to the adapter.
 */
export function ConnectionsPage() {
    return (
        <DashboardPage<typeof connectionsPage> name="connections" loading={<ConnectionsLoading />}>
            {({ notes, sharing, ...lists }) => (
                <div className="space-y-4 md:space-y-6">
                    <Suspense fallback={null}>
                        <OAuthToastHandler />
                    </Suspense>

                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Connections</h1>

                    {notes.length > 0 && <WithdrawnNotes notes={notes} />}

                    <Suspense fallback={null}>
                        <ConnectionSharingProvider value={sharing}>
                            <ConnectionsTabs {...lists} />
                        </ConnectionSharingProvider>
                    </Suspense>
                </div>
            )}
        </DashboardPage>
    );
}
