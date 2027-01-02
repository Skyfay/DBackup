import { z } from "zod";

import { found, moment, object, type RouteNotes } from "./describe";
import { SuccessResponse } from "./schemas/common";
import { TenantInvitation, TenantMember } from "./schemas/tenant-people";

export const tenantPeopleNotes = {
    "GET /tenants/:id/members": {
        tag: "Tenants",
        id: "listTenantMembers",
        title: "List Tenant Members",
        text: `
            The members of a tenant with their group there. Whoever manages the tenants and looks after
            this one also gets \`accounts\`, the accounts they may add, and \`groups\`, the groups of the
            tenant they may give, like Add member on Platform > Tenants.
        `,
        access: "`platform-tenants:read` for a tenant the caller looks after, or `users:read` in the tenant of the request itself, a session working there or a key made there. A key of another tenant gets `403`.",
        answers: {
            200: { text: "The members", schema: found(object({
                members: z.array(TenantMember),
                accounts: z.array(object({ id: z.string(), name: z.string(), email: z.string(), platformAdmin: z.boolean() })).optional().describe("The accounts Add member offers, only with `platform-tenants:write`"),
                groups: z.array(object({ id: z.string(), name: z.string(), fullAccess: z.boolean() })).optional().describe("The groups of the tenant the caller may give there, only on the way of the platform"),
            })) },
            404: "No tenant with this ID, or one beyond the platform group of the caller",
        },
    },

    "POST /tenants/:id/members": {
        tag: "Tenants",
        id: "addTenantMember",
        title: "Add Tenant Member",
        text: `
            Adds an existing account to the tenant with a group of the tenant, or gives a member another
            group. Nobody gives a group that may do more than they may in that tenant, changes their own
            membership or that of a platform admin, also not the key of a platform admin. Written into the
            audit log of the tenant with the key.
        `,
        access: "`platform-tenants:write` for a tenant the caller looks after, who adds any account they see: the people of the tenants their platform group reaches, every account but a platform admin's for a reach of all tenants. Or `users:write` in the tenant of the request itself, which gives a group only to its own people, never one beyond what the key holds. Someone of another tenant joins by an invitation.",
        body: {
            userId: { example: "usr_9f2c1a" },
            groupId: { description: "A group of this tenant", example: "grp_operators" },
        },
        answers: {
            200: { text: "The account works in the tenant with the group", schema: SuccessResponse },
            403: "The permission is missing, the group may do more than the caller may there, the account is the caller's own or a platform admin's, or works in another tenant",
            404: "The tenant, the group or the account is gone, or beyond the caller",
        },
    },

    "PATCH /tenants/:id/members/:userId": {
        tag: "Tenants",
        id: "updateTenantMember",
        title: "Change Tenant Member",
        params: { userId: "The id of the account" },
        text: `
            Gives a member of the tenant another group, with the rules and the rights of Add Tenant
            Member. On the way of the platform an account that is no member yet is added.
        `,
        body: {
            groupId: { example: "grp_viewers" },
        },
        answers: {
            200: { text: "Changed", schema: SuccessResponse },
            403: true,
            404: true,
        },
    },

    "DELETE /tenants/:id/members/:userId": {
        tag: "Tenants",
        id: "removeTenantMember",
        title: "Remove Tenant Member",
        params: { userId: "The id of the account" },
        text: `
            Takes an account out of the tenant. The account stays with its other tenants, and its
            sessions that worked in the tenant pick another one. A tenant keeps someone who manages its
            members, so its last member with \`users:write\` stays. Nobody takes out a member whose group may
            do more than they may there.
        `,
        access: "`platform-tenants:write` for a tenant the caller looks after, or `users:write` in the tenant of the request itself",
        answers: {
            200: { text: "Removed", schema: SuccessResponse },
            400: "The last member who manages the members",
            404: true,
        },
    },

    "GET /tenants/:id/invitations": {
        tag: "Tenants",
        id: "listTenantInvitations",
        title: "List Tenant Invitations",
        text: `
            The links of the tenant nobody used yet and that still work, newest first. Never a token,
            DBackup keeps only its hash.
        `,
        access: "`platform-tenants:read` for a tenant the caller looks after, or `users:read` in the tenant of the request itself",
        answers: {
            200: { text: "The open links", schema: found(z.array(TenantInvitation)) },
            404: true,
        },
    },

    "POST /tenants/:id/invitations": {
        tag: "Tenants",
        id: "createTenantInvitation",
        title: "Create Tenant Invitation",
        text: `
            Makes a link that adds one person to the tenant with a group, with the account they have or
            a new one. The token comes back this once. The link is the address of DBackup with \`path\`. A
            link works only while whoever made it may still give its group there, and a tenant has at most
            100 open links. Written into the audit log of the tenant with the note and the key.
        `,
        access: "`platform-tenants:write` for a tenant the caller looks after, who gives a group no bigger than what the owner of the key may in that tenant, or `users:write` in the tenant of the request itself, who gives a group no bigger than what the key holds.",
        body: {
            groupId: "A group of this tenant",
            note: "Who the link is for, shown in the list of open links and kept in the audit log",
            days: { default: 7 },
        },
        example: { groupId: "grp_operators", note: "Jana, new at Acme", days: 7 },
        answers: {
            201: { text: "The link, with its token once", schema: found(object({
                id: z.string(),
                token: z.string().meta({ description: "Shown this once", example: "3qG7v2Xr0kQd8yJb1mN5pL6sT9wZcA4eH2iU0oRfK8E" }),
                path: z.string().meta({ example: "/invite?token=3qG7v2Xr0kQd8yJb1mN5pL6sT9wZcA4eH2iU0oRfK8E" }),
                expiresAt: moment(),
                group: object({ id: z.string(), name: z.string() }),
            })) },
            400: "Invalid body, or the tenant has 100 open links",
            403: "The permission is missing, or the group may do more than the caller may there",
            404: "The tenant or the group is gone, or the tenant is beyond the caller",
        },
    },

    "DELETE /tenants/:id/invitations/:invitationId": {
        tag: "Tenants",
        id: "revokeTenantInvitation",
        title: "Revoke Tenant Invitation",
        params: { invitationId: "The id of the link" },
        text: `
            Takes back a link of the tenant nobody used yet. Whoever opens it is told to ask for a new
            one. Written into the audit log of the tenant with the key.
        `,
        access: "`platform-tenants:write` for a tenant the caller looks after, or `users:write` in the tenant of the request itself",
        answers: {
            200: { text: "Revoked", schema: SuccessResponse },
            404: "The link was used, revoked or ran out, or belongs to another tenant",
        },
    },
} satisfies RouteNotes;
