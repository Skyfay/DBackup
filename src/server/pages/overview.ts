import type { ProvidedSummary } from "@/components/dashboard/widgets/status-banner";
import { hasPermissionWithContext, type Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { canUseQuickSetup } from "@/lib/auth/sign-in-target";
import { getDashboardOverview } from "@/services/dashboard/overview-service";
import { hasNothingToBackUp, ownBackupReach, quickSetupFits } from "@/services/dashboard/start-page";
import { listSharedDatabases } from "@/services/tenant/shared-databases";
import { getTenantSummaries } from "../actions/tenant/tenant";
import type { PageAnswer } from "./page-answer";

/** The databases other tenants back up for this one now, for the banner of a tenant without jobs. */
async function providedSummary(tenantId: string): Promise<ProvidedSummary | null> {
    const held = (await listSharedDatabases(tenantId)).filter((database) => database.until === null && !database.serverGone);
    if (held.length === 0) return null;
    return {
        providers: [...new Set(held.map((database) => database.providerName))],
        databases: held.length,
        servers: new Set(held.map((database) => database.sourceId)).size,
    };
}

/** The Overview. `from` says that someone just signed in. */
export async function overviewPage(viewer: Viewer, { from }: { from?: string }): Promise<PageAnswer<{ model: OverviewModel | null }>> {
    // An account that works in no tenant yet reads nothing of one, and every page it may not open
    // leads here, so it gets a calm note instead of widgets that would fail.
    if (!viewer.tenantId && !viewer.allTenants) return { props: { model: null } };
    const { permissions } = viewer;

    // Right after signing in, someone who may set DBackup up and has nothing to back up yet
    // starts on the Quick Setup. Only then: the Overview stays reachable from the sidebar.
    // A tenant with nothing to back up itself, whose databases another tenant backs up, never starts
    // there, and neither does one without a database that may add none, since a database is required.
    const reach = await ownBackupReach();
    if (from === "sign-in") {
        return { goTo: quickSetupFits(reach) && canUseQuickSetup(permissions) && await hasNothingToBackUp() ? "/dashboard/setup" : "/dashboard" };
    }

    return { props: { model: await overviewModel(viewer, reach.jobs) } };
}

async function overviewModel(viewer: Viewer, ownJobs: boolean) {
    const { permissions } = viewer;
    // In All tenants whoever may see the tenants sees each with how it is doing, the failed ones first.
    const showsTenants = viewer.allTenants && hasPermissionWithContext(viewer, PERMISSIONS.PLATFORM.TENANTS_READ);
    const [overview, summaries] = await Promise.all([getDashboardOverview(), showsTenants ? getTenantSummaries() : null]);

    return {
        overview,
        summaries: summaries?.success ? summaries.data : null,
        provided: overview.health.state === "empty" && !ownJobs && viewer.tenantId ? await providedSummary(viewer.tenantId) : null,
        ownJobs,
        canViewHistory: permissions.includes(PERMISSIONS.HISTORY.READ),
        canViewStorage: permissions.includes(PERMISSIONS.STORAGE.READ),
        canViewJobs: permissions.includes(PERMISSIONS.JOBS.READ),
        canManageJobs: permissions.includes(PERMISSIONS.JOBS.WRITE) && ownJobs,
        canExecute: permissions.includes(PERMISSIONS.JOBS.EXECUTE),
    };
}

type OverviewModel = Awaited<ReturnType<typeof overviewModel>>;
