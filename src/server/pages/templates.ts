import { TEMPLATE_TABLE_IDS } from "@/components/dashboard/templates/template-tables";
import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getTablePreferences } from "@/services/user/preference-service";

/** The Templates page. Its lists load on their own, this says who may do what. */
export async function templatesPage(viewer: Viewer) {
    // Every tenant has templates of its own, so All tenants asks which first.
    if (viewer.allTenants) return { pickTenant: true as const };
    return {
        props: {
            layouts: await getTablePreferences(viewer.id, Object.values(TEMPLATE_TABLE_IDS)),
            canManage: viewer.permissions.includes(PERMISSIONS.TEMPLATES.WRITE),
        },
    };
}
