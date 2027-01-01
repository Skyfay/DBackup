import type { Metadata } from "next";
import { hasPermissionWithContext } from "@/lib/auth/access-control";
import { redirectWithoutTenant } from "@/app/dashboard/no-tenant-redirect";
import { redirectWithoutRight } from "@/app/dashboard/right-redirect";
import { getReadPermissionForAdapterType, PERMISSIONS } from "@/lib/auth/permissions";
import { toConnectionChoices } from "@/services/adapters/connection-choices";
import { connectionOptions } from "@/services/sharing/connection-options";
import { getEncryptionProfiles } from "@/app/actions/backup/encryption";
import { getTablePreferences, getViewMode } from "@/services/user/preference-service";
import { JOBS_PAGE_ID, JOBS_TABLE_ID } from "@/components/dashboard/jobs/job-tables";
import { TenantKeyed } from "@/components/tenant/tenant-keyed";
import { JobsClient } from "./jobs-client";

/** The name of the browser tab, which the root layout ends with the name of the instance. */
export const metadata: Metadata = { title: "Jobs" };

export default async function JobsPage() {
    await redirectWithoutTenant();
    const viewer = await redirectWithoutRight(PERMISSIONS.JOBS.READ);
    const permissions = viewer.permissions;
    const canManage = permissions.includes(PERMISSIONS.JOBS.WRITE);

    // Only the job form picks connections, so they are read only for someone who can open it.
    // The destinations and channels other tenants share with this one are among them.
    const choices = async (type: "database" | "storage" | "notification") =>
        canManage ? toConnectionChoices(await connectionOptions(type), hasPermissionWithContext(viewer, getReadPermissionForAdapterType(type))) : [];

    // The key list goes through its Server Action, which checks who may read the Vault.
    const [sources, destinations, notificationChannels, keys, layouts, savedView] = await Promise.all([
        choices("database"),
        choices("storage"),
        choices("notification"),
        getEncryptionProfiles(),
        getTablePreferences(viewer.id, [JOBS_TABLE_ID]),
        getViewMode(viewer.id, JOBS_PAGE_ID),
    ]);

    return (
        <div className="space-y-4 md:space-y-6">
            {/* The header bar already names the page in its breadcrumb. */}
            <h1 className="sr-only">Jobs</h1>
            <TenantKeyed>
                <JobsClient
                    canManage={canManage}
                    canExecute={permissions.includes(PERMISSIONS.JOBS.EXECUTE)}
                    canViewHistory={permissions.includes(PERMISSIONS.HISTORY.READ)}
                    canViewStorage={permissions.includes(PERMISSIONS.STORAGE.READ)}
                    sources={sources}
                    destinations={destinations}
                    notificationChannels={notificationChannels}
                    encryptionProfiles={
                        keys.success && keys.data
                            ? keys.data.map((profile) => ({ id: profile.id, name: profile.name, description: profile.description, jobCount: profile._count.jobs }))
                            : []
                    }
                    initialLayout={layouts[JOBS_TABLE_ID] ?? null}
                    initialView={savedView ?? "table"}
                />
            </TenantKeyed>
        </div>
    );
}
