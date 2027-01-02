import { breadcrumbTenant } from "@/components/layout/tenant-switch";
import { quickSetupTenants } from "@/components/tenant/new-record";
import { hasPermissionWithContext, type Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { taskColorCss } from "@/lib/core/task-colors";
import { HOME_TENANT_ID } from "@/lib/tenant/home";
import { ownBackupReach, showsQuickSetup } from "@/services/dashboard/start-page";
import { getInstanceName } from "@/services/system/system-settings-service";
import { updateService } from "@/services/system/update-service";
import { tenantService } from "@/services/tenant/tenant-service";
import { getTrashDays } from "@/services/trash/trash-service";
import { getTableDefaults, getTaskColors } from "@/services/user/preference-service";

/** What every page of the dashboard stands in: the sidebar, the header, the tenants and the preferences of the viewer. */
export async function dashboardShell(viewer: Viewer) {
    // An account that works in no tenant yet, and is not in All tenants, reads nothing of a tenant:
    // every such query would refuse it and take each page down with it.
    const inTenant = Boolean(viewer.tenantId || viewer.allTenants);
    const [tenants, tenantCount, updateInfo, reach, tableDefaults, trashDays, taskColors, instanceName] = await Promise.all([
        // The tenants the viewer may switch to, which the head of the sidebar offers from two on.
        tenantService.switchable(viewer.id, viewer.isPlatformAdmin),
        // With one tenant the head and the breadcrumb name DBackup, with more the tenant.
        tenantService.count(),
        // The last answer of GitHub, so a page never waits for it.
        updateService.getUpdateInfo(),
        // Quick Setup adds a database and builds a job of the tenant's own, which a tenant that may
        // add no database, or has nothing to back up itself, cannot.
        inTenant
            ? Promise.all([showsQuickSetup(), ownBackupReach()]).then(([shows, own]) => ({ quickSetup: shows && own.databases && own.jobs, databases: own.databases }))
            : { quickSetup: false, databases: true },
        getTableDefaults(viewer.id),
        getTrashDays(),
        getTaskColors(viewer.id),
        getInstanceName(),
    ]);
    // The platform names itself where a tenant may not add something itself.
    const platform = tenantCount > 1 ? await tenantService.find(HOME_TENANT_ID) : null;
    const { isPlatformAdmin, tenantId: activeTenantId, allTenants, permissions } = viewer;

    return {
        userId: viewer.id,
        permissions,
        view: {
            tenants,
            activeTenantId,
            allTenants,
            isPlatformAdmin,
            tenantCount,
            platformName: platform?.name,
            // In All tenants Quick Setup asks for its tenant, so it shows while one of them could take it.
            showQuickSetup: reach.quickSetup && (!allTenants || quickSetupTenants(tenants, isPlatformAdmin).length > 0),
            ownDatabases: reach.databases,
        },
        // What the head of the sidebar offers of the tenants: All tenants for whoever may open it, the
        // numbers and Manage tenants for whoever may see them, New tenant for whoever may create them.
        // A platform group that reaches only some tenants would create one it can never open.
        tenantAccess: {
            opensAll: viewer.opensAllTenants,
            see: hasPermissionWithContext(viewer, PERMISSIONS.PLATFORM.TENANTS_READ),
            create: isPlatformAdmin || (hasPermissionWithContext(viewer, PERMISSIONS.PLATFORM.TENANTS_WRITE) && viewer.platformGroup?.allTenants === true),
        },
        // The group in the tenant and the platform group, like "Viewer + Support", or Platform admin.
        groupName: [viewer.role?.name, viewer.platformGroup?.name].filter(Boolean).join(" + ") || (isPlatformAdmin ? "Platform admin" : undefined),
        tenantName: breadcrumbTenant({ tenants, activeTenantId, allTenants, tenantCount }),
        instanceName: instanceName || undefined,
        update: { available: updateInfo.updateAvailable, current: updateInfo.currentVersion, latest: updateInfo.latestVersion },
        tableDefaults,
        trashDays,
        // The colors the viewer picked for the tasks, over the ones of globals.css. Empty for the default.
        taskColorCss: taskColorCss(taskColors),
    };
}
