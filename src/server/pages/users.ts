import { API_KEYS_PAGE_ID, API_KEYS_TABLE_ID } from "@/components/dashboard/api-keys/api-keys-tables";
import { AUDIT_PAGE_ID } from "@/components/dashboard/audit/audit-tables";
import { GROUPS_PAGE_ID, GROUPS_TABLE_ID } from "@/components/dashboard/groups/groups-tables";
import { SIGN_IN_PAGE_ID, SIGN_IN_TABLE_ID } from "@/components/dashboard/sign-in/sign-in-tables";
import { USERS_TABLE_ID, type UsersPageAttention } from "@/components/dashboard/users/users-tables";
import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { HOME_TENANT_ID } from "@/lib/tenant/home";
import { tenantService } from "@/services/tenant/tenant-service";
import { getTablePreferences, getViewMode } from "@/services/user/preference-service";
import { getUsersPageAttention } from "@/services/user/users-model";

/**
 * Users & Groups under Administration. Its tabs load on their own, this says which ones show. The
 * sign-in providers are one of them only with one tenant, with more they are the platform's.
 */
export async function usersPage(viewer: Viewer) {
    const can = (permission: string) => viewer.permissions.includes(permission);
    const canReadUsers = can(PERMISSIONS.USERS.READ);
    const canReadGroups = can(PERMISSIONS.GROUPS.READ);
    const canReadAudit = can(PERMISSIONS.AUDIT.READ);
    const canReadApiKeys = can(PERMISSIONS.API_KEYS.READ);
    // The providers are seen with the settings too, as on an install of one tenant before platform groups.
    const canReadSignIn = (can(PERMISSIONS.PLATFORM.SIGN_IN_READ) || can(PERMISSIONS.SETTINGS.READ)) && await tenantService.count() <= 1;
    if (!canReadUsers && !canReadGroups && !canReadAudit && !canReadApiKeys && !canReadSignIn) return { goTo: "/dashboard" };

    // All tenants changes no tenant: the members, groups and keys belong to one, every account is under Platform.
    if (viewer.allTenants) return { pickTenant: true as const };

    const [attention, layouts, groupsView, apiKeysView, auditView, signInView] = await Promise.all([
        getUsersPageAttention(viewer.tenantId ?? HOME_TENANT_ID),
        getTablePreferences(viewer.id, [USERS_TABLE_ID, GROUPS_TABLE_ID, API_KEYS_TABLE_ID, SIGN_IN_TABLE_ID]),
        getViewMode(viewer.id, GROUPS_PAGE_ID),
        getViewMode(viewer.id, API_KEYS_PAGE_ID),
        getViewMode(viewer.id, AUDIT_PAGE_ID),
        getViewMode(viewer.id, SIGN_IN_PAGE_ID),
    ]);
    // The dot of a tab the viewer cannot open stays out, so the page never hints at it.
    const visibleAttention: UsersPageAttention = {
        users: canReadUsers ? attention.users : undefined,
        apikeys: canReadApiKeys ? attention.apikeys : undefined,
    };
    return {
        props: {
            canReadUsers,
            canManageUsers: can(PERMISSIONS.USERS.WRITE),
            canReadGroups,
            canManageGroups: can(PERMISSIONS.GROUPS.WRITE),
            canReadApiKeys,
            canManageApiKeys: can(PERMISSIONS.API_KEYS.WRITE),
            canOpenRuns: can(PERMISSIONS.HISTORY.READ),
            canReadAudit,
            canReadSignIn,
            canManageSignIn: can(PERMISSIONS.PLATFORM.SIGN_IN_WRITE),
            viewerPlatformAdmin: viewer.isPlatformAdmin,
            attention: visibleAttention,
            layouts,
            groupsView: groupsView ?? "table",
            apiKeysView: apiKeysView ?? "table",
            auditView: auditView ?? "table",
            signInView: signInView ?? "table",
        },
    };
}
