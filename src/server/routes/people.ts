import type { FastifyInstance } from "fastify";

import { auth } from "@/lib/auth";
import { checkPermissionWithContext, hasPermissionWithContext, tenantOf } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { reachCovers } from "@/lib/auth/platform-group-caps";
import { requestHeaders } from "@/lib/server/request-headers";
import { logViewOf } from "@/services/audit/log-reach";
import { accountsSeenReach, maySeeAccount, maySeePlatformAccount } from "@/services/user/account-visibility";
import { getGroupDetails } from "@/services/user/group-details";
import { getGroupsModel, getPlatformGroupsModel } from "@/services/user/groups-model";
import { platformPeopleOf } from "@/services/user/platform-people";
import { getUserDetails } from "@/services/user/user-details";
import { getAllUsersModel } from "@/services/user/users-all-model";
import { getUsersModel } from "@/services/user/users-model";
import { apiRoute, refuse } from "../api-route";

const GONE = "The user no longer exists";

/** The users and the groups of the page Users & Groups. */
export function peopleRoutes(app: FastifyInstance): void {
    /**
     * The Users tab: every user with how they sign in, their group and their sessions. Never a
     * password hash or a token. In All tenants every account of the instance with its group in each
     * tenant, for whoever may see the accounts of the platform like `/api/platform/users`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/users",
        requires: PERMISSIONS.USERS.READ,
        failure: "The users could not be loaded",
        handler: async ({ ctx }) => {
            // Every account of the instance is what Platform > Users & Groups shows, so it needs the same right there.
            if (ctx.allTenants) checkPermissionWithContext(ctx, PERMISSIONS.PLATFORM.ACCOUNTS_READ);
            const data = ctx.allTenants ? await getAllUsersModel(ctx.userId, ctx.isPlatformAdmin) : await getUsersModel(ctx.userId, ctx.isPlatformAdmin, tenantOf(ctx));
            return Response.json({ success: true, data });
        },
    });

    /**
     * The panel of one user: sign-in methods, open sessions, API keys and their latest activity. Only
     * of an account the caller may see: the people of their tenant with `users:read`, and the accounts
     * the Users tab under Platform lists with `platform-accounts:read`, which like that list takes no
     * API key for it alone.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/users/:id",
        requires: [PERMISSIONS.USERS.READ, PERMISSIONS.PLATFORM.ACCOUNTS_READ],
        failure: "The user could not be loaded",
        handler: async ({ ctx, params: { id } }) => {
            // In All tenants the panel may be of any account of the instance, so it needs the right to see them.
            const ofPlatform = ctx.allTenants
                || (ctx.authMethod === "session" && !hasPermissionWithContext(ctx, PERMISSIONS.USERS.READ) && hasPermissionWithContext(ctx, PERMISSIONS.PLATFORM.ACCOUNTS_READ));
            checkPermissionWithContext(ctx, ofPlatform ? PERMISSIONS.PLATFORM.ACCOUNTS_READ : PERMISSIONS.USERS.READ);
            // An account the caller may not see reads like one that does not exist.
            if (!(await (ofPlatform ? maySeePlatformAccount(ctx, id) : maySeeAccount(ctx, id)))) return refuse(404, GONE);
            // The session of the viewer is marked in the list, so the panel never offers to end it.
            const session = ctx.authMethod === "session" ? await auth.api.getSession({ headers: await requestHeaders() }).catch(() => null) : null;
            // The activity follows the view of the log the caller has, like the Audit log tab.
            // The API keys and the activity are of the open tenant, which the accounts of the platform show only within their reach.
            const withTenantRecords = !ofPlatform || !ctx.tenantId || reachCovers(await accountsSeenReach(ctx), ctx.tenantId);
            const data = await getUserDetails(id, session?.session.id ?? null, Date.now(), await logViewOf(ctx), withTenantRecords);
            return data ? Response.json({ success: true, data }) : refuse(404, GONE);
        },
    });

    /**
     * The people of the MSP who open the tenant of the request through the platform, the platform
     * admins and the members of each platform group that reaches it, for the part Through the platform
     * of the Users tab. Read only, for whoever may see the users of the tenant. Never in All tenants,
     * which is no tenant.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/users/platform-people",
        requires: PERMISSIONS.USERS.READ,
        failure: "The people of the platform could not be loaded",
        handler: async ({ ctx }) => Response.json({ success: true, data: await platformPeopleOf(tenantOf(ctx)) }),
    });

    /**
     * The Groups tab: every group with its permissions and members. The people outside the groups only
     * for a viewer who may see the users. In All tenants the groups of every tenant, read only, for
     * whoever may see the accounts of the platform like `/api/platform/groups`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/groups",
        requires: PERMISSIONS.GROUPS.READ,
        failure: "The groups could not be loaded",
        handler: async ({ ctx }) => {
            // The groups of every tenant are what Platform > Users & Groups shows, so they need the same right.
            if (ctx.allTenants) checkPermissionWithContext(ctx, PERMISSIONS.PLATFORM.ACCOUNTS_READ);
            const data = ctx.allTenants
                ? await getPlatformGroupsModel(ctx.userId, await accountsSeenReach(ctx))
                : await getGroupsModel(ctx.userId, ctx.isPlatformAdmin, hasPermissionWithContext(ctx, PERMISSIONS.USERS.READ), tenantOf(ctx));
            return Response.json({ success: true, data });
        },
    });

    /** The history of one group: when it was made, how its permissions changed and who moved in. */
    apiRoute(app, {
        method: "GET",
        url: "/api/groups/:id",
        requires: PERMISSIONS.GROUPS.READ,
        failure: "The group could not be loaded",
        handler: async ({ ctx, params }) => {
            // In All tenants the group may be of any tenant, so it needs the right to see the accounts of the platform, like the panel of a user there.
            if (ctx.allTenants) checkPermissionWithContext(ctx, PERMISSIONS.PLATFORM.ACCOUNTS_READ);
            const data = await getGroupDetails(params.id);
            return data ? Response.json({ success: true, data }) : refuse(404, "The group no longer exists");
        },
    });
}
