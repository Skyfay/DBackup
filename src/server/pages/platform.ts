import { PLATFORM_GROUPS_TABLE_ID, TENANT_GROUPS_TABLE_ID, TENANTS_TABLE_ID } from "@/components/dashboard/platform/platform-tables";
import { SIGN_IN_PAGE_ID, SIGN_IN_TABLE_ID } from "@/components/dashboard/sign-in/sign-in-tables";
import { withSummaries } from "@/components/dashboard/tenants/tenant-words";
import { USERS_TABLE_ID } from "@/components/dashboard/users/users-tables";
import { hasPermissionWithContext, type Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { managedTenantRows } from "@/services/tenant/tenant-admin";
import { tenantSummaries } from "@/services/tenant/tenant-summaries";
import { accountsSeenReach } from "@/services/user/account-visibility";
import { platformTenantNames } from "@/services/user/groups-model";
import { platformGroupService } from "@/services/user/platform-group-service";
import { getTablePreferences, getViewMode } from "@/services/user/preference-service";

/**
 * The tenants of this DBackup with what each holds, under Platform. Someone of a platform group
 * sees the tenants their group reaches (`managedTenantRows`), never one they are only a member of.
 * Whoever may manage them creates, changes, deletes and gives members here.
 */
export async function tenantsPage(viewer: Viewer) {
    const [tenants, layouts] = await Promise.all([
        managedTenantRows({ id: viewer.id, isPlatformAdmin: viewer.isPlatformAdmin }),
        getTablePreferences(viewer.id, [TENANTS_TABLE_ID]),
    ]);
    const canManage = hasPermissionWithContext(viewer, PERMISSIONS.PLATFORM.TENANTS_WRITE);
    const ids = tenants.map((tenant) => tenant.id);
    // Every row is a tenant the viewer looks after, and only one who reaches every tenant reaches a new one.
    const [summaries, managedIds, reachesAll] = await Promise.all([
        tenantSummaries(ids),
        !canManage ? [] : viewer.isPlatformAdmin ? null : platformGroupService.reachedAmong(viewer.id, ids),
        canManage && !viewer.isPlatformAdmin ? platformGroupService.reachesAll(viewer.id) : false,
    ]);
    return {
        props: {
            rows: withSummaries(tenants, summaries),
            activeTenantId: viewer.tenantId,
            viewerId: viewer.id,
            canManage,
            managedIds,
            canCreate: canManage && (viewer.isPlatformAdmin || reachesAll),
            viewerPlatformAdmin: viewer.isPlatformAdmin,
            // Someone of a platform group sees where their view comes from, like "Read only, through Support".
            through: viewer.platformGroup?.name ?? null,
            initialLayout: layouts[TENANTS_TABLE_ID] ?? null,
        },
    };
}

/**
 * Users & Groups under Platform. Its lists load on their own and read every tenant, or for someone
 * of a platform group of some tenants the tenants it reaches.
 */
export async function platformUsersPage(viewer: Viewer) {
    const can = (permission: Permission) => hasPermissionWithContext(viewer, permission);
    const canReadAccounts = can(PERMISSIONS.PLATFORM.ACCOUNTS_READ);
    const [layouts, signInView, tenantNames] = await Promise.all([
        getTablePreferences(viewer.id, [USERS_TABLE_ID, SIGN_IN_TABLE_ID, PLATFORM_GROUPS_TABLE_ID, TENANT_GROUPS_TABLE_ID]),
        getViewMode(viewer.id, SIGN_IN_PAGE_ID),
        // The accounts and groups name their tenants, the ones of the reach of the viewer and no other.
        canReadAccounts ? accountsSeenReach({ ...viewer, userId: viewer.id }).then(platformTenantNames) : [],
    ]);
    return {
        props: {
            tenantNames,
            canReadAccounts,
            canManageAccounts: can(PERMISSIONS.PLATFORM.ACCOUNTS_WRITE),
            // The providers are seen with the settings too, as on an install of one tenant before platform groups.
            canReadSignIn: can(PERMISSIONS.PLATFORM.SIGN_IN_READ) || can(PERMISSIONS.SETTINGS.READ),
            canManageSignIn: can(PERMISSIONS.PLATFORM.SIGN_IN_WRITE),
            layouts,
            signInView: signInView ?? "table",
        },
    };
}
