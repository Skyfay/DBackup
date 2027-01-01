import { PERMISSIONS } from "@/lib/auth/permissions";
import { ONE_TENANT_GUARD, explain } from "./reasons";
import type { Area } from "./types";

const { PLATFORM, TENANT_SETTINGS, USERS } = PERMISSIONS;

const READS = explain(ONE_TENANT_GUARD, USERS.READ, PLATFORM.TENANTS_READ);
const WRITES = explain(ONE_TENANT_GUARD, USERS.WRITE, PLATFORM.TENANTS_WRITE);
const NEW_TENANT = "a new tenant starts with groups and presets of its own";
const TEMPLATES = "a template changes the groups made from it in every tenant it reaches";
const CANDIDATES = { [PLATFORM.TENANTS_WRITE]: "adds who could become a member" };

export const platform: Area = {
    "GET /api/platform/groups": { needs: [PLATFORM.ACCOUNTS_READ], apiKey: false },
    "GET /api/platform/platform-groups": { needs: [PLATFORM.ACCOUNTS_READ], apiKey: false },
    "GET /api/platform/users": { needs: [PLATFORM.ACCOUNTS_READ], apiKey: false },
    "GET /api/tenants": { needs: [PLATFORM.TENANTS_READ], apiKey: "home" },
    "POST /api/tenants": { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home", writesInAllTenants: NEW_TENANT },
    "GET /api/tenants/[id]": { needs: [PLATFORM.TENANTS_READ], apiKey: "home" },
    "PATCH /api/tenants/[id]": { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home" },
    "DELETE /api/tenants/[id]": { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home", writesInAllTenants: "a tenant goes with everything it holds" },
    "GET /api/tenants/[id]/invitations": {
        own: { needs: [[USERS.READ, PLATFORM.TENANTS_READ]], also: WRITES },
        other: { needs: [PLATFORM.TENANTS_READ], apiKey: "home" },
    },
    "POST /api/tenants/[id]/invitations": {
        own: { needs: [[USERS.WRITE, PLATFORM.TENANTS_WRITE]], also: READS },
        other: { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home" },
    },
    "DELETE /api/tenants/[id]/invitations/[invitationId]": {
        own: { needs: [[USERS.WRITE, PLATFORM.TENANTS_WRITE]], also: READS },
        other: { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home" },
    },
    "GET /api/tenants/[id]/logo": { self: "the logo of a tenant the caller sees, else the answer of a tenant without one" },
    "POST /api/tenants/[id]/logo": {
        own: { needs: [TENANT_SETTINGS.WRITE] },
        other: { closed: "a logo is changed only from inside its tenant" },
    },
    "DELETE /api/tenants/[id]/logo": {
        own: { needs: [TENANT_SETTINGS.WRITE] },
        other: { closed: "a logo is changed only from inside its tenant" },
    },
    "GET /api/tenants/[id]/members": {
        own: { needs: [[USERS.READ, PLATFORM.TENANTS_READ]], also: { ...WRITES, ...CANDIDATES } },
        other: { needs: [PLATFORM.TENANTS_READ], apiKey: "home", also: CANDIDATES },
    },
    "POST /api/tenants/[id]/members": {
        own: { needs: [[USERS.WRITE, PLATFORM.TENANTS_WRITE]], also: READS },
        other: { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home" },
    },
    "PATCH /api/tenants/[id]/members/[userId]": {
        own: { needs: [[USERS.WRITE, PLATFORM.TENANTS_WRITE]], also: READS },
        other: { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home" },
    },
    "DELETE /api/tenants/[id]/members/[userId]": {
        own: { needs: [[USERS.WRITE, PLATFORM.TENANTS_WRITE]], also: READS },
        other: { needs: [PLATFORM.TENANTS_WRITE], apiKey: "home" },
    },
    "auth/platform-group.ts bulkDeletePlatformGroups": { needs: [PLATFORM.ACCOUNTS_WRITE] },
    "auth/platform-group.ts createPlatformGroup": { needs: [PLATFORM.ACCOUNTS_WRITE] },
    "auth/platform-group.ts createPlatformUser": { needs: [PLATFORM.ACCOUNTS_WRITE] },
    "auth/platform-group.ts deletePlatformGroup": { needs: [PLATFORM.ACCOUNTS_WRITE] },
    "auth/platform-group.ts setUserPlatformGroup": { needs: [PLATFORM.ACCOUNTS_WRITE] },
    "auth/platform-group.ts updatePlatformGroup": { needs: [PLATFORM.ACCOUNTS_WRITE] },
    "auth/tenant-group-template.ts bulkDeleteTenantGroupTemplates": { needs: [PLATFORM.ACCOUNTS_WRITE], writesInAllTenants: TEMPLATES },
    "auth/tenant-group-template.ts deleteTenantGroupTemplate": { needs: [PLATFORM.ACCOUNTS_WRITE], writesInAllTenants: TEMPLATES },
    "auth/tenant-group-template.ts previewTenantGroupTemplate": { needs: [PLATFORM.ACCOUNTS_WRITE] },
    "auth/tenant-group-template.ts saveTenantGroupTemplate": { needs: [PLATFORM.ACCOUNTS_WRITE], writesInAllTenants: TEMPLATES },
    "tenant/invitation.ts acceptInvitation": { self: "joins the tenant of the link with the own account" },
    "tenant/invitation.ts acceptInvitationWithNewAccount": { open: "whoever holds the link of an invitation makes an account with it" },
    "tenant/invitation.ts createInvitation": { needs: [USERS.WRITE] },
    "tenant/invitation.ts listInvitations": { needs: [USERS.READ] },
    "tenant/invitation.ts previewInvitation": { open: "whoever holds the link of an invitation sees what it is for" },
    "tenant/invitation.ts revokeInvitation": { needs: [USERS.WRITE] },
    "tenant/members.ts getTenantMembers": { needs: [PLATFORM.TENANTS_READ], also: CANDIDATES },
    "tenant/members.ts setPlatformAdmin": { platformAdmin: true },
    "tenant/members.ts setTenantMember": { needs: [PLATFORM.TENANTS_WRITE] },
    "tenant/tenant-on-demand.ts followTenantOnDemand": { needs: [PLATFORM.TENANTS_WRITE], writesInAllTenants: "the platform sets what each customer may start" },
    "tenant/tenant-on-demand.ts getTenantOnDemand": { needs: [PLATFORM.TENANTS_READ] },
    "tenant/tenant-on-demand.ts setTenantOnDemand": { needs: [PLATFORM.TENANTS_WRITE] },
    "tenant/tenant-settings.ts renameOwnTenant": { needs: [TENANT_SETTINGS.WRITE] },
    "tenant/tenant-settings.ts saveTenantDefaultChannelsAction": { needs: [TENANT_SETTINGS.WRITE] },
    "tenant/tenant-settings.ts saveTenantNotificationEventsAction": { needs: [TENANT_SETTINGS.WRITE] },
    "tenant/tenant-settings.ts sendTenantTestNotificationAction": { needs: [TENANT_SETTINGS.WRITE] },
    "tenant/tenant.ts bulkDeleteTenants": { needs: [PLATFORM.TENANTS_WRITE], writesInAllTenants: "a tenant goes with everything it holds" },
    "tenant/tenant.ts createTenant": { needs: [PLATFORM.TENANTS_WRITE], writesInAllTenants: NEW_TENANT },
    "tenant/tenant.ts deleteTenant": { needs: [PLATFORM.TENANTS_WRITE], writesInAllTenants: "a tenant goes with everything it holds" },
    "tenant/tenant.ts getTenantSummaries": { needs: [PLATFORM.TENANTS_READ] },
    "tenant/tenant.ts renameTenant": { needs: [PLATFORM.TENANTS_WRITE] },
    "tenant/tenant.ts setTenantAllowances": { needs: [PLATFORM.TENANTS_WRITE] },
    "tenant/tenant.ts setTenantNetwork": { needs: [PLATFORM.TENANTS_WRITE] },
    "tenant/tenant.ts setTenantSharing": { needs: [PLATFORM.TENANTS_WRITE] },
    "tenant/tenant.ts switchTenant": { self: "opens a tenant the caller belongs to or reaches" },
};
