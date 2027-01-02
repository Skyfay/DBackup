import { BACKUPS_PAGE_ID, BACKUPS_TABLE_ID, DESTINATIONS_PAGE_ID } from "@/components/dashboard/storage/explorer/backup-tables";
import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";
import { hasSharedDatabases } from "@/services/tenant/shared-databases";
import { getTablePreferences, getViewMode } from "@/services/user/preference-service";

const log = logger.child({ page: "backups" });

/** The Backups page. Whoever may not read backups sees there that they may not. */
export async function backupsPage(viewer: Viewer) {
    const { permissions, tenantId } = viewer;
    const [layouts, backupsView, destinationsView, hasShared] = await Promise.all([
        getTablePreferences(viewer.id, [BACKUPS_TABLE_ID]),
        getViewMode(viewer.id, BACKUPS_PAGE_ID),
        getViewMode(viewer.id, DESTINATIONS_PAGE_ID),
        // The backups of shared databases join the list, while a server of another tenant gives
        // databases to this one. All tenants has no tenant of its own, and a failure only leaves them out.
        tenantId && permissions.includes(PERMISSIONS.STORAGE.READ)
            ? hasSharedDatabases(tenantId).catch((error: unknown) => {
                log.warn("Checking for shared databases failed", { tenantId }, wrapError(error));
                return false;
            })
            : false,
    ]);
    return {
        props: {
            canDownload: permissions.includes(PERMISSIONS.STORAGE.DOWNLOAD),
            canRestore: permissions.includes(PERMISSIONS.STORAGE.RESTORE),
            canDelete: permissions.includes(PERMISSIONS.STORAGE.DELETE),
            // Decides whether the key recovery dialog may offer to save a typed key, since doing
            // so creates a vault profile.
            canManageVault: permissions.includes(PERMISSIONS.VAULT.WRITE),
            canViewHistory: permissions.includes(PERMISSIONS.HISTORY.READ),
            // The alerts belong to a destination of one tenant, so they change with the right to change its
            // destinations and only while that tenant is open, never in All tenants.
            canEditAlerts: permissions.includes(PERMISSIONS.DESTINATIONS.WRITE) && Boolean(tenantId) && !viewer.allTenants,
            hasShared,
            // Back up now of a database another tenant's server gives to this one, like Run now of a job.
            canBackUpShared: permissions.includes(PERMISSIONS.JOBS.EXECUTE),
            initialLayout: layouts[BACKUPS_TABLE_ID] ?? null,
            initialViews: { backups: backupsView ?? "table", destinations: destinationsView ?? "table" },
        },
    };
}

/**
 * The restore page. All tenants restores nothing, a restore happens in the tenant of the backup, so
 * the page says so there and opens the same restore in that tenant.
 */
export async function restorePage(viewer: Viewer) {
    const { permissions, allTenants } = viewer;
    if (!allTenants && !permissions.includes(PERMISSIONS.STORAGE.RESTORE)) return { goTo: "/dashboard/backups" };
    return {
        props: {
            allTenants,
            // Decides whether the key recovery dialog may offer to save a typed key, since doing so
            // creates a vault profile.
            canManageVault: permissions.includes(PERMISSIONS.VAULT.WRITE),
            canDownload: permissions.includes(PERMISSIONS.STORAGE.DOWNLOAD),
            canRestoreConfig: viewer.isPlatformAdmin,
        },
    };
}
