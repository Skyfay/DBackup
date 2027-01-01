"use client";

import { useSearchParams } from "next/navigation";
import type { PageProps } from "@/client/pages";
import { NoTenantNote } from "@/components/dashboard/no-tenant-note";
import { ActivityPanel } from "@/components/dashboard/widgets/activity-panel";
import { BackupCalendar } from "@/components/dashboard/widgets/backup-calendar";
import { DashboardRefresh } from "@/components/dashboard/widgets/dashboard-refresh";
import { KpiCards } from "@/components/dashboard/widgets/kpi-cards";
import { StatsStrip } from "@/components/dashboard/widgets/stats-strip";
import { StatusBanner } from "@/components/dashboard/widgets/status-banner";
import { StorageDestinations } from "@/components/dashboard/widgets/storage-destinations";
import { TenantsCard } from "@/components/dashboard/widgets/tenants-card";
import { UpcomingRuns } from "@/components/dashboard/widgets/upcoming-runs";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { overviewPage } from "@/server/pages/overview";
import { OverviewLoading } from "./loading";

export function OverviewPage() {
    const signedIn = useSearchParams().get("from") === "sign-in";
    return (
        <DashboardPage<typeof overviewPage> name="overview" query={signedIn ? "from=sign-in" : ""} loading={<OverviewLoading />}>
            {({ model }) => (model ? <Overview {...model} /> : <NoTenantNote />)}
        </DashboardPage>
    );
}

type OverviewModel = NonNullable<PageProps<typeof overviewPage>["model"]>;

function Overview({ overview, summaries, provided, ownJobs, canViewHistory, canViewStorage, canViewJobs, canManageJobs, canExecute }: OverviewModel) {
    return (
        <DashboardRefresh hasRunningJobs={overview.strip.runningNow + overview.strip.queuedNow > 0}>
            <h1 className="sr-only">Overview</h1>
            <div className="space-y-4 md:space-y-6">
                <StatusBanner
                    health={overview.health}
                    canExecute={canExecute}
                    canViewHistory={canViewHistory}
                    canManageJobs={canManageJobs}
                    ownJobs={ownJobs}
                    provided={provided}
                    canViewBackups={canViewStorage}
                />
                {summaries && <TenantsCard summaries={summaries} />}
                <KpiCards
                    kpis={overview.kpis}
                    historyHref={canViewHistory ? "/dashboard/history" : undefined}
                    storageHref={canViewStorage ? "/dashboard/backups" : undefined}
                />
                <StatsStrip strip={overview.strip} />
                <UpcomingRuns schedule={overview.upcoming} />
                <div className="grid gap-4 md:gap-6 xl:grid-cols-3">
                    <ActivityPanel
                        className="xl:col-span-2"
                        activity={overview.activity}
                        executions={overview.latestExecutions}
                        jobs={overview.jobs}
                        canViewHistory={canViewHistory}
                        canViewJobs={canViewJobs}
                        canExecute={canExecute}
                    />
                    <div className="grid content-start gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-1">
                        <StorageDestinations {...overview.destinations} />
                        <BackupCalendar {...overview.calendar} />
                    </div>
                </div>
            </div>
        </DashboardRefresh>
    );
}
