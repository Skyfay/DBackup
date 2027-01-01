import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AuthContext } from "@/lib/auth/access-control";
import { tenantRouteAccess, type TenantRouteAccess } from "@/lib/auth/tenant-route-access";
import { NotFoundError } from "@/lib/logging/errors";
import { createInvitationAs, INVITATION_GONE, invitationsOf, InviteSchema, revokeInvitationAs } from "@/services/tenant/invitation-admin";
import { actorIn, membersFor, setMemberAs, setOwnTenantMemberAs, tenantCallerOf } from "@/services/tenant/member-admin";
import { membershipService } from "@/services/tenant/membership-service";
import { apiRoute, firstIssue, readBody, refuse } from "../api-route";

/** `tenantRouteAccess` decides, since two rights lead here: managing the tenants, or the users of this one. */
const BY_TENANT = "tenantRouteAccess checks the right on the platform or in the tenant itself";

const GroupSchema = z.object({ groupId: z.string().min(1).max(200) });

const AddSchema = z.object({
    userId: z.string().min(1).max(200),
    /** The group of the tenant the account gets there. */
    groupId: z.string().min(1).max(200),
});

type Granted = Exclude<TenantRouteAccess, { kind: "refused" }>;

/** Gives an account a group of the tenant, or takes it out with null, through the way the caller may. */
const setGroup = (access: Granted, ctx: AuthContext, tenantId: string, userId: string, groupId: string | null) => access.kind === "platform"
    ? setMemberAs(access.actor, tenantId, userId, groupId)
    : setOwnTenantMemberAs(tenantCallerOf(ctx), userId, groupId);

/** Who acts on an invitation and what they may there: on the platform as its owner may in the tenant, in the tenant itself as the session or the key. */
const inviterOf = async (access: Granted, ctx: AuthContext, tenantId: string) => ({
    by: { id: ctx.userId, apiKeyId: ctx.authMethod === "apikey" ? ctx.apiKeyId ?? null : null },
    caps: access.kind === "platform" ? await actorIn(access.actor, tenantId) : ctx,
});

/** The members and the invitations of one tenant. */
export function tenantPeopleRoutes(app: FastifyInstance): void {
    /**
     * The members of a tenant with their group. Whoever manages the tenants and looks after this one
     * also gets the accounts they may add and the groups they may give, like Add member on
     * Platform > Tenants. A key or a session of the tenant itself with `users:read` gets the members.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/tenants/:id/members",
        signedIn: BY_TENANT,
        failure: "The members could not be read",
        handler: async ({ ctx, params: { id } }) => {
            const access = await tenantRouteAccess(ctx, id, false);
            if (access.kind === "refused") return refuse(access.status, access.error);
            if (access.kind === "tenant") return Response.json({ success: true, data: { members: await membershipService.members(id) } });
            // Add member offers its accounts and groups only to whoever may change the members.
            const changes = (await tenantRouteAccess(ctx, id, true)).kind === "platform";
            return Response.json({ success: true, data: await membersFor(access.actor, id, changes) });
        },
    });

    /**
     * Adds an existing account to a tenant with a group, or gives a member another group. Whoever
     * manages the tenants adds any account they see. A key or a session of the tenant itself with
     * `users:write` gives a group only to the people of its tenant, others join by an invitation.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/tenants/:id/members",
        signedIn: BY_TENANT,
        failure: "The member could not be added",
        handler: async ({ ctx, params: { id }, request }) => {
            const access = await tenantRouteAccess(ctx, id, true);
            if (access.kind === "refused") return refuse(access.status, access.error);
            const { body, refused } = await readBody(request, AddSchema, firstIssue);
            if (refused) return refused;
            await setGroup(access, ctx, id, body.userId, body.groupId);
            return Response.json({ success: true });
        },
    });

    /**
     * Gives a member of the tenant another group, with the rules of Add member: nobody gives or takes
     * a group that may do more than they may in that tenant, nor changes their own membership.
     */
    apiRoute(app, {
        method: "PATCH",
        url: "/api/tenants/:id/members/:userId",
        signedIn: BY_TENANT,
        failure: "The member could not be changed",
        handler: async ({ ctx, params: { id, userId }, request }) => {
            const access = await tenantRouteAccess(ctx, id, true);
            if (access.kind === "refused") return refuse(access.status, access.error);
            const { body, refused } = await readBody(request, GroupSchema, "Name the group, groupId.");
            if (refused) return refused;
            await setGroup(access, ctx, id, userId, body.groupId);
            return Response.json({ success: true });
        },
    });

    /** Takes an account out of the tenant. The account stays, with its other tenants. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/tenants/:id/members/:userId",
        signedIn: BY_TENANT,
        failure: "The member could not be removed",
        handler: async ({ ctx, params: { id, userId } }) => {
            const access = await tenantRouteAccess(ctx, id, true);
            if (access.kind === "refused") return refuse(access.status, access.error);
            await setGroup(access, ctx, id, userId, null);
            return Response.json({ success: true });
        },
    });

    /**
     * The open links of a tenant, newest first, never a token. For whoever manages the tenants and
     * looks after this one, and for a key or a session of the tenant itself with `users:read`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/tenants/:id/invitations",
        signedIn: BY_TENANT,
        failure: "The invitations could not be read",
        handler: async ({ ctx, params: { id } }) => {
            const access = await tenantRouteAccess(ctx, id, false);
            if (access.kind === "refused") return refuse(access.status, access.error);
            return Response.json({ success: true, data: await invitationsOf(id) });
        },
    });

    /**
     * Makes a link that adds someone to the tenant with a group, working for 1 to 30 days. The token
     * comes back once, only its hash stays. Nobody hands out a group that may do more than they may in
     * that tenant.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/tenants/:id/invitations",
        signedIn: BY_TENANT,
        failure: "The invitation could not be created",
        handler: async ({ ctx, params: { id }, request }) => {
            const access = await tenantRouteAccess(ctx, id, true);
            if (access.kind === "refused") return refuse(access.status, access.error);
            const { body, refused } = await readBody(request, InviteSchema, firstIssue);
            if (refused) return refused;
            const { by, caps } = await inviterOf(access, ctx, id);
            // The link is the address of DBackup with `path`, which the browser of the person opens.
            return Response.json({ success: true, data: await createInvitationAs(by, caps, id, body) }, { status: 201 });
        },
    });

    /**
     * Takes back a link of the tenant nobody used yet, with the rights that make one. Nobody takes
     * back a link that gives more than they may in the tenant, like they make none.
     */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/tenants/:id/invitations/:invitationId",
        signedIn: BY_TENANT,
        failure: "The invitation could not be revoked",
        handler: async ({ ctx, params: { id, invitationId } }) => {
            try {
                const access = await tenantRouteAccess(ctx, id, true);
                if (access.kind === "refused") return refuse(access.status, access.error);
                const { by, caps } = await inviterOf(access, ctx, id);
                await revokeInvitationAs(by, caps, id, invitationId);
                return Response.json({ success: true });
            } catch (error: unknown) {
                if (error instanceof NotFoundError) return refuse(404, INVITATION_GONE);
                throw error;
            }
        },
    });
}
