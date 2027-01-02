import { VAULT_TABLE_IDS } from "@/components/dashboard/vault/vault-tables";
import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getTablePreferences } from "@/services/user/preference-service";
import { getVaultAttention, getVaultCounts } from "@/services/vault/vault-counts";

/** The Vault. Its lists load on their own, this says who may do what. */
export async function vaultPage(viewer: Viewer) {
    // Keys and logins are those of one tenant, which the viewer picks first in All tenants.
    if (viewer.allTenants) return { pickTenant: true as const };
    const { permissions } = viewer;
    const canReadCredentials = permissions.includes(PERMISSIONS.CREDENTIALS.READ);
    const [counts, attention, layouts] = await Promise.all([
        getVaultCounts(),
        // The dot of a tab the viewer cannot open stays out, so the page never hints at it.
        getVaultAttention(canReadCredentials),
        getTablePreferences(viewer.id, Object.values(VAULT_TABLE_IDS)),
    ]);
    return {
        props: {
            counts,
            attention,
            layouts,
            access: {
                canReadCredentials,
                canWrite: permissions.includes(PERMISSIONS.CREDENTIALS.WRITE),
                canDelete: permissions.includes(PERMISSIONS.CREDENTIALS.DELETE),
                canReveal: permissions.includes(PERMISSIONS.CREDENTIALS.REVEAL),
                canManageKeys: permissions.includes(PERMISSIONS.VAULT.WRITE),
            },
        },
    };
}
