import { hasPermissionWithContext, type Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS, TRASH_ADMIN_PERMISSION } from "@/lib/auth/permissions";
import { HOME_TENANT_ID } from "@/lib/tenant/home";
import { getSettingsModel } from "@/services/system/settings-model";
import { tenantService } from "@/services/tenant/tenant-service";
import { getTenantSettingsModel } from "@/services/tenant/tenant-settings-model";

/** The settings of the open tenant, on an instance with more than one: its name and logo, where its own events go and Recently deleted. */
export async function tenantSettingsPage(viewer: Viewer) {
    // All tenants changes no tenant, so it asks which one to open the settings of.
    if (viewer.allTenants) return { pickTenant: true as const };
    if (!viewer.tenantId || !hasPermissionWithContext(viewer, PERMISSIONS.TENANT_SETTINGS.READ)) return { goTo: "/dashboard" };
    return {
        props: {
            model: await getTenantSettingsModel(viewer.tenantId, {
                canManage: hasPermissionWithContext(viewer, PERMISSIONS.TENANT_SETTINGS.WRITE),
                isPlatformAdmin: viewer.isPlatformAdmin,
                readsChannels: hasPermissionWithContext(viewer, PERMISSIONS.NOTIFICATIONS.READ),
                trash: { permissions: viewer.permissions, isPlatformAdmin: viewer.isPlatformAdmin, canManage: hasPermissionWithContext(viewer, TRASH_ADMIN_PERMISSION) },
            }),
        },
    };
}

/**
 * The settings of the instance: Settings with one tenant, Platform settings with more. Whoever may
 * read the settings opens them, as before tenants, and only who may change them saves. With one
 * tenant Recently deleted is a part of them too, for whoever may read the tenant settings, and
 * restores for whoever may change them. With more it is a part of the tenant settings.
 */
export async function platformSettingsPage(viewer: Viewer) {
    const tenantCount = await tenantService.count();
    const withTrash = tenantCount <= 1 && hasPermissionWithContext(viewer, PERMISSIONS.TENANT_SETTINGS.READ);
    // The fields pick connections of the home tenant, so a right to read them in another tenant says nothing.
    const atHome = viewer.isPlatformAdmin || viewer.tenantId === HOME_TENANT_ID;
    const model = await getSettingsModel({
        canManage: hasPermissionWithContext(viewer, PERMISSIONS.SETTINGS.WRITE),
        isPlatformAdmin: viewer.isPlatformAdmin,
        allTenants: viewer.allTenants,
        reads: {
            destinations: atHome && hasPermissionWithContext(viewer, PERMISSIONS.DESTINATIONS.READ),
            channels: atHome && hasPermissionWithContext(viewer, PERMISSIONS.NOTIFICATIONS.READ),
        },
        trash: withTrash
            ? { permissions: viewer.permissions, isPlatformAdmin: viewer.isPlatformAdmin, canManage: hasPermissionWithContext(viewer, TRASH_ADMIN_PERMISSION) }
            : null,
    });
    return { props: { model, tenantCount, viewerName: viewer.name || viewer.email || "Admin" } };
}
