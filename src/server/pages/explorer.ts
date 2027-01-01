import { DATABASES_PAGE_ID } from "@/components/dashboard/explorer/explorer-ids";
import { hasPermissionWithContext, type Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { SEE_SHARING_PERMISSION, SHARE_PERMISSION } from "@/lib/tenant/sharing";
import { serverSharingOf } from "@/services/tenant/server-sharing";
import { getViewMode } from "@/services/user/preference-service";

/** The Database Explorer. */
export async function explorerPage({ id, permissions }: Viewer) {
    return {
        props: {
            canOpenBackups: permissions.includes(PERMISSIONS.STORAGE.READ),
            canRestore: permissions.includes(PERMISSIONS.STORAGE.RESTORE),
            canDownload: permissions.includes(PERMISSIONS.STORAGE.DOWNLOAD),
            canDelete: permissions.includes(PERMISSIONS.STORAGE.DELETE),
            canManageVault: permissions.includes(PERMISSIONS.VAULT.WRITE),
            canViewHistory: permissions.includes(PERMISSIONS.HISTORY.READ),
            canExecute: permissions.includes(PERMISSIONS.JOBS.EXECUTE),
            initialView: (await getViewMode(id, DATABASES_PAGE_ID)) ?? "table",
        },
    };
}

/** The page of a database. */
export async function explorerDatabasePage({ permissions }: Viewer) {
    return {
        props: {
            canBrowse: permissions.includes(PERMISSIONS.SOURCES.READ),
            canOpenBackups: permissions.includes(PERMISSIONS.STORAGE.READ),
        },
    };
}

/** The page of a server. */
export async function explorerServerPage(viewer: Viewer) {
    return {
        props: {
            canOpenBackups: hasPermissionWithContext(viewer, PERMISSIONS.STORAGE.READ),
            // Only a tenant that shares gives databases away, only while there is another tenant to give one to, and
            // only whoever may see the shared databases sees the card, read only without the right to share.
            sharing: await serverSharingOf(viewer.tenantId, {
                see: hasPermissionWithContext(viewer, SEE_SHARING_PERMISSION),
                assign: hasPermissionWithContext(viewer, SHARE_PERMISSION),
            }),
        },
    };
}
