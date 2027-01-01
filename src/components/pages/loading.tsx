/** The pages of the dashboard while they load, each in the shape of its page, so the content drops into place. */

import { SettingsSkeleton } from "@/components/dashboard/settings/settings-skeleton";
import { ListPageSkeleton, RecordPageSkeleton } from "@/components/layout/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const panel = "rounded-xl border bg-card shadow-sm";

/** The Overview while it loads. */
export function OverviewLoading() {
    return (
        <div className="space-y-4 md:space-y-6" aria-busy="true">
            <span className="sr-only">Loading overview</span>

            <div className={cn(panel, "flex items-center gap-3 p-4")}>
                <Skeleton className="size-9 shrink-0 rounded-lg" />
                <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="h-3 w-72 max-w-full" />
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
                {Array.from({ length: 4 }, (_, i) => (
                    <div key={i} className={cn(panel, "space-y-3 p-4 md:p-5")}>
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-8 w-20" />
                        <Skeleton className="h-3 w-28" />
                        <Skeleton className="h-10 w-full" />
                    </div>
                ))}
            </div>

            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border shadow-sm md:grid-cols-4 xl:grid-cols-8">
                {Array.from({ length: 8 }, (_, i) => (
                    <div key={i} className="space-y-2 bg-card px-4 py-3">
                        <Skeleton className="h-3 w-20" />
                        <Skeleton className="h-6 w-10" />
                    </div>
                ))}
            </div>

            <div className={cn(panel, "space-y-3 p-4 md:p-5")}>
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-24 w-full" />
            </div>

            <div className="grid gap-4 md:gap-6 xl:grid-cols-3">
                <div className={cn(panel, "space-y-4 p-4 md:p-5 xl:col-span-2")}>
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-44 w-full md:h-52" />
                    <div className="space-y-3 border-t pt-4">
                        {Array.from({ length: 6 }, (_, i) => (
                            <Skeleton key={i} className="h-10 w-full" />
                        ))}
                    </div>
                </div>
                <div className="grid content-start gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-1">
                    <div className={cn(panel, "space-y-4 p-4 md:p-5")}>
                        <Skeleton className="h-4 w-40" />
                        {Array.from({ length: 4 }, (_, i) => (
                            <Skeleton key={i} className="h-9 w-full" />
                        ))}
                    </div>
                    <div className={cn(panel, "space-y-4 p-4 md:p-5")}>
                        <Skeleton className="h-4 w-32" />
                        <Skeleton className="h-36 w-full" />
                    </div>
                </div>
            </div>
        </div>
    );
}

/** The Jobs page while it loads: its tab, the numbers and the jobs. */
export function JobsLoading() {
    return <ListPageSkeleton label="Loading the jobs" tabsClassName="md:w-40" rowClassName="h-14" />;
}

/** Connections while they load: the tabs of the four lists, the numbers and the list. */
export function ConnectionsLoading() {
    return <ListPageSkeleton label="Loading the connections" tabsClassName="md:w-[36rem]" />;
}

/** The Backups page while it loads: its tabs, the numbers and the list. */
export function BackupsLoading() {
    return <ListPageSkeleton label="Loading the backups" tabsClassName="md:w-64" />;
}

/** The restore page while it loads: the backup on top, its steps, its rows and the bar at its foot. */
export function RestoreLoading() {
    return (
        <div className="space-y-4 md:space-y-6" aria-busy="true">
            <span className="sr-only">Loading the restore</span>
            <div className="flex items-center gap-3">
                <Skeleton className="h-8 w-24" />
                <Skeleton className="size-10 shrink-0 rounded-lg" />
                <div className="min-w-0 space-y-2">
                    <Skeleton className="h-5 w-56" />
                    <Skeleton className="h-3 w-72 max-w-full" />
                </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <Skeleton className="h-16 rounded-xl" />
                <Skeleton className="h-16 rounded-xl" />
            </div>
            <div className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
                <Skeleton className="h-8 w-60" />
                {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-12 w-full" />)}
            </div>
            <Skeleton className="h-16 rounded-xl" />
        </div>
    );
}

/** The Database Explorer while it loads: its tabs, the numbers and the list. */
export function ExplorerLoading() {
    return <ListPageSkeleton label="Loading the databases" tabsClassName="md:w-64" />;
}

/** The page of a database while it loads. */
export function DatabaseLoading() {
    return <RecordPageSkeleton label="Loading the database" />;
}

/** The page of a server while it loads. */
export function ServerLoading() {
    return <RecordPageSkeleton label="Loading the server" />;
}

/** History while it loads: its tabs, the numbers of 30 days and the runs. */
export function HistoryLoading() {
    return <ListPageSkeleton label="Loading the history" tabsClassName="md:w-64" />;
}

/** The page of a run while it loads. */
export function RunLoading() {
    return <RecordPageSkeleton label="Loading the run" />;
}

/** Quick Setup while it loads: its parts stacked on the left, what they add up to beside them. */
export function SetupLoading() {
    return (
        <div className="grid gap-4 md:gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]" aria-busy="true">
            <span className="sr-only">Loading the quick setup</span>
            <div className="space-y-3">
                <Skeleton className="h-48 rounded-xl" />
                {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-14 rounded-xl" />)}
            </div>
            <Skeleton className="hidden h-96 rounded-xl xl:block" />
        </div>
    );
}

/** The Vault while it loads: its tabs, the numbers and the list. */
export function VaultLoading() {
    return <ListPageSkeleton label="Loading the Vault" tabsClassName="md:w-56" rows={4} />;
}

/** Users & Groups while it loads: its tabs, the numbers and the list. */
export function UsersLoading() {
    return <ListPageSkeleton label="Loading users and groups" tabsClassName="md:w-72" rows={5} rowClassName="h-12" />;
}

/** The profile while it loads, in the frame of Settings it is built in. */
export function ProfileLoading() {
    return <SettingsSkeleton label="Loading your profile" />;
}

/** The Tenants page while it loads: its tab, the numbers and the tenants. */
export function TenantsLoading() {
    return <ListPageSkeleton label="Loading the tenants" tabsClassName="md:w-40" rowClassName="h-12" />;
}

/** Users & Groups of the platform while it loads: its tabs, the numbers and the list. */
export function PlatformUsersLoading() {
    return <ListPageSkeleton label="Loading every account" tabsClassName="md:w-96" rows={5} rowClassName="h-12" />;
}

/** The Templates page while it loads: its tabs, the numbers and the list. */
export function TemplatesLoading() {
    return <ListPageSkeleton label="Loading the templates" tabsClassName="md:w-[36rem]" rows={4} rowClassName="h-12" />;
}

/** Settings while they load, those of the tenant and those of the platform. */
export function SettingsLoading() {
    return <SettingsSkeleton />;
}
