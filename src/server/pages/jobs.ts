import { JOBS_PAGE_ID, JOBS_TABLE_ID } from "@/components/dashboard/jobs/job-tables";
import { hasPermissionWithContext, type Viewer } from "@/lib/auth/access-control";
import { getReadPermissionForAdapterType, PERMISSIONS } from "@/lib/auth/permissions";
import { toConnectionChoices } from "@/services/adapters/connection-choices";
import { connectionOptions } from "@/services/sharing/connection-options";
import { getTablePreferences, getViewMode } from "@/services/user/preference-service";
import { getEncryptionProfiles } from "../actions/backup/encryption";

export async function jobsPage(viewer: Viewer) {
    const { permissions } = viewer;
    const canManage = permissions.includes(PERMISSIONS.JOBS.WRITE);

    // Only the job form picks connections, so they are read only for someone who can open it.
    // The destinations and channels other tenants share with this one are among them.
    const choices = async (type: "database" | "storage" | "notification") =>
        canManage ? toConnectionChoices(await connectionOptions(type), hasPermissionWithContext(viewer, getReadPermissionForAdapterType(type))) : [];

    // The key list goes through its action, which checks who may read the Vault.
    const [sources, destinations, notificationChannels, keys, layouts, savedView] = await Promise.all([
        choices("database"),
        choices("storage"),
        choices("notification"),
        getEncryptionProfiles(),
        getTablePreferences(viewer.id, [JOBS_TABLE_ID]),
        getViewMode(viewer.id, JOBS_PAGE_ID),
    ]);

    return {
        props: {
            canManage,
            canExecute: permissions.includes(PERMISSIONS.JOBS.EXECUTE),
            canViewHistory: permissions.includes(PERMISSIONS.HISTORY.READ),
            canViewStorage: permissions.includes(PERMISSIONS.STORAGE.READ),
            sources,
            destinations,
            notificationChannels,
            encryptionProfiles: keys.success && keys.data
                ? keys.data.map((profile) => ({ id: profile.id, name: profile.name, description: profile.description, jobCount: profile._count.jobs }))
                : [],
            initialLayout: layouts[JOBS_TABLE_ID] ?? null,
            initialView: savedView ?? "table",
        },
    };
}
