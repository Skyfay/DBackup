import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { canUseQuickSetup } from "@/lib/auth/sign-in-target";
import { getEncryptionProfiles } from "@/services/backup/encryption-service";
import { ownBackupReach, quickSetupFits } from "@/services/dashboard/start-page";

/** The Quick Setup, for whoever may create all its required parts. */
export async function setupPage({ allTenants, permissions }: Viewer) {
    // What the Quick Setup makes belongs to one tenant, which All tenants asks for first. It changes
    // nothing itself, so the check of the rights to create waits for that tenant.
    if (allTenants) return { pickTenant: true as const };
    // The Database part is required, so a tenant without a database that may add none, or without a
    // place for the backups, could never finish.
    if (!canUseQuickSetup(permissions) || !quickSetupFits(await ownBackupReach())) return { goTo: "/dashboard" };

    return {
        props: {
            canCreateVault: permissions.includes(PERMISSIONS.VAULT.WRITE),
            canCreateNotification: permissions.includes(PERMISSIONS.NOTIFICATIONS.WRITE),
            canRunJob: permissions.includes(PERMISSIONS.JOBS.EXECUTE),
            canOpenVault: permissions.includes(PERMISSIONS.VAULT.READ),
            // Only the name and the description of a key reach the browser, never the key itself. A
            // destination that takes only encrypted backups needs one of them also from someone who may
            // only read the Vault, and a job writer picks keys in the job form too.
            keys: (await getEncryptionProfiles()).map((profile) => ({ id: profile.id, name: profile.name, detail: profile.description ?? "" })),
        },
    };
}
