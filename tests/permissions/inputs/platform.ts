import { INVITATION_TOKEN } from "../extras";
import { TENANT_EVENT_DEFINITIONS } from "@/lib/notifications/tenant-events";
import { pictureForm } from "./account";
import { PASSWORD } from "./people";
import type { Inputs, RouteInput } from "./types";

const call = (...args: unknown[]) => ({ args: () => args });
/** The own tenant of the caller and another one, each with a group and a person of its own. */
const perTenant = (make: (tenant: { id: string; groupId: string; userId: string; invitationId: string }) => RouteInput) => ({
    own: make({ id: "acme", groupId: "free-group", userId: "member-of-both", invitationId: "acme-invitation" }),
    other: make({ id: "globex", groupId: "globex-plain", userId: "member-of-both", invitationId: "globex-invitation" }),
});
const platformGroup = { name: "Newcomer", platformPermissions: [], tenantPermissions: [], allTenants: false, tenantIds: ["acme"] };
const template = { name: "Newcomer", permissions: [], allTenants: false, tenantIds: ["acme"] };
const person = { name: "Newcomer", email: "new@acme.example", password: PASSWORD };
const TENANT_EVENT = TENANT_EVENT_DEFINITIONS[0].id;
const empty = { params: { id: "empty" } };

export const platform: Inputs = {
    "POST /api/tenants": { body: { name: "Probe" } },
    "PATCH /api/tenants/[id]": { ...empty, body: { name: "Probe" } },
    "DELETE /api/tenants/[id]": { ...empty, query: { confirmed: "true" } },
    "GET /api/tenants/[id]/invitations": perTenant(({ id }) => ({ params: { id } })),
    "POST /api/tenants/[id]/invitations": perTenant(({ id, groupId }) => ({ params: { id }, body: { groupId } })),
    "DELETE /api/tenants/[id]/invitations/[invitationId]": perTenant(({ id, invitationId }) => ({ params: { id, invitationId } })),
    "POST /api/tenants/[id]/logo": perTenant(({ id }) => ({ params: { id }, body: pictureForm() })),
    "DELETE /api/tenants/[id]/logo": perTenant(({ id }) => ({ params: { id } })),
    "GET /api/tenants/[id]/members": perTenant(({ id }) => ({ params: { id } })),
    "POST /api/tenants/[id]/members": perTenant(({ id, groupId }) => ({ params: { id }, body: { userId: "member", groupId } })),
    "PATCH /api/tenants/[id]/members/[userId]": perTenant(({ id, userId, groupId }) => ({ params: { id, userId }, body: { groupId } })),
    "DELETE /api/tenants/[id]/members/[userId]": perTenant(({ id, userId }) => ({ params: { id, userId } })),
    "auth/platform-group.ts bulkDeletePlatformGroups": call(["free-platform-group"]),
    "auth/platform-group.ts createPlatformGroup": call(platformGroup),
    "auth/platform-group.ts createPlatformUser": call({ ...person, platformGroup: { kind: "group", id: "free-platform-group" } }),
    "auth/platform-group.ts deletePlatformGroup": call("free-platform-group"),
    "auth/platform-group.ts setUserPlatformGroup": call("member", { kind: "group", id: "free-platform-group" }),
    "auth/platform-group.ts updatePlatformGroup": call("free-platform-group", platformGroup),
    "auth/tenant-group-template.ts bulkDeleteTenantGroupTemplates": call(["second-template"]),
    "auth/tenant-group-template.ts deleteTenantGroupTemplate": call("template"),
    "auth/tenant-group-template.ts previewTenantGroupTemplate": call("template", template),
    "auth/tenant-group-template.ts saveTenantGroupTemplate": call(null, template),
    "tenant/invitation.ts acceptInvitation": call(INVITATION_TOKEN),
    "tenant/invitation.ts acceptInvitationWithNewAccount": call(INVITATION_TOKEN, person),
    "tenant/invitation.ts createInvitation": call({ groupId: "free-group" }),
    "tenant/invitation.ts previewInvitation": call(INVITATION_TOKEN),
    "tenant/invitation.ts revokeInvitation": call("acme-invitation"),
    "tenant/members.ts getTenantMembers": call("acme"),
    "tenant/members.ts setPlatformAdmin": call("member", true),
    "tenant/members.ts setTenantMember": call("globex", "member", "globex-plain"),
    "tenant/tenant-on-demand.ts followTenantOnDemand": call("globex", "database", "assignment"),
    "tenant/tenant-on-demand.ts getTenantOnDemand": call("globex"),
    "tenant/tenant-on-demand.ts setTenantOnDemand": call("globex", 5),
    "tenant/tenant-settings.ts renameOwnTenant": call("acme", "Probe"),
    "tenant/tenant-settings.ts saveTenantDefaultChannelsAction": call("acme", ["acme-mail"]),
    "tenant/tenant-settings.ts saveTenantNotificationEventsAction": call("acme", [TENANT_EVENT], { enabled: true }),
    "tenant/tenant-settings.ts sendTenantTestNotificationAction": call("acme", TENANT_EVENT),
    "tenant/tenant.ts bulkDeleteTenants": call(["empty"]),
    "tenant/tenant.ts createTenant": call("Another probe"),
    "tenant/tenant.ts deleteTenant": call("empty", true),
    "tenant/tenant.ts renameTenant": call("empty", "Probe"),
    "tenant/tenant.ts setTenantAllowances": call("empty", { databases: true }),
    "tenant/tenant.ts setTenantNetwork": call("empty", { blocks: true, allowed: [] }),
    "tenant/tenant.ts setTenantSharing": call("empty", true),
    "tenant/tenant.ts switchTenant": call("default"),
};
