"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { HistoryClient } from "@/components/dashboard/history/history-client";
import { runHref } from "@/components/dashboard/history/run-links";
import { RunPage } from "@/components/dashboard/history/run-page";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { historyPage } from "@/server/pages/history";
import { HistoryLoading, RunLoading } from "./loading";

export function HistoryPage() {
    const router = useRouter();
    // Links from before a run had a page of its own, like in older notifications, still open the run.
    const executionId = useSearchParams().get("executionId");
    useEffect(() => {
        if (executionId) router.replace(runHref(executionId));
    }, [executionId, router]);
    if (executionId) return <HistoryLoading />;

    return (
        <DashboardPage<typeof historyPage> name="history" loading={<HistoryLoading />}>
            {({ access }) => (
                <>
                    {/* The header bar names the page. */}
                    <h1 className="sr-only">History</h1>
                    <Suspense>
                        <HistoryClient access={access} />
                    </Suspense>
                </>
            )}
        </DashboardPage>
    );
}

export function HistoryRunPage() {
    return (
        <DashboardPage<typeof historyPage> name="history" loading={<RunLoading />}>
            {({ access }) => (
                <>
                    {/* The head of the page names the run, the header bar the page. */}
                    <h1 className="sr-only">Run</h1>
                    <Suspense>
                        <RunPage access={access} />
                    </Suspense>
                </>
            )}
        </DashboardPage>
    );
}
