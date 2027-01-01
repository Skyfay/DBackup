import { CONNECTION_TABLE_IDS, CONNECTIONS_PAGE_ID, type ConnectionAttention } from "@/components/adapter/connection-tables";
import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { SEE_SHARING_PERMISSION, SHARE_PERMISSION } from "@/lib/tenant/sharing";
import { getConnectionAttention } from "@/services/adapters/adapter-service";
import { withdrawnConnections } from "@/services/sharing/withdrawn";
import { serverSharingOf } from "@/services/tenant/server-sharing";
import { getTablePreferences, getViewMode } from "@/services/user/preference-service";

export async function connectionsPage(viewer: Viewer) {
    const { permissions } = viewer;
    const [attention, layouts, savedView, sharing, withdrawn] = await Promise.all([
        getConnectionAttention(),
        getTablePreferences(viewer.id, Object.values(CONNECTION_TABLE_IDS)),
        getViewMode(viewer.id, CONNECTIONS_PAGE_ID),
        // The card Shared with tenants in the details of a database, like on the page of its server.
        serverSharingOf(viewer.tenantId, { see: permissions.includes(SEE_SHARING_PERMISSION), assign: permissions.includes(SHARE_PERMISSION) }),
        // What other tenants stopped sharing with this one lately. In All tenants nothing.
        viewer.tenantId ? withdrawnConnections(viewer.tenantId) : [],
    ]);

    // Dots only for the tabs the user can open, so the page never hints at the others.
    const canViewStorage = permissions.includes(PERMISSIONS.DESTINATIONS.READ);
    const canViewChannels = permissions.includes(PERMISSIONS.NOTIFICATIONS.READ);
    const visibleAttention: ConnectionAttention = {
        databases: permissions.includes(PERMISSIONS.SOURCES.VIEW) ? attention.databases : undefined,
        sources: canViewStorage ? attention.sources : undefined,
        destinations: canViewStorage ? attention.destinations : undefined,
        notifications: canViewChannels ? attention.notifications : undefined,
    };
    return {
        props: {
            permissions,
            attention: visibleAttention,
            layouts,
            initialView: savedView ?? "table",
            sharing,
            // A note only about a kind the user may list.
            notes: withdrawn.filter((note) => (note.kind === "destination" ? canViewStorage : canViewChannels)),
        },
    };
}
