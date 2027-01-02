import type { FastifyInstance } from "fastify";

import { hasPermissionWithContext, tenantOf, type AuthContext } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getApiKeyDetails } from "@/services/auth/api-key-details";
import { getApiKeysModel } from "@/services/auth/api-keys-model";
import { getSsoProvidersModel } from "@/services/sso/sso-providers-model";
import { accountsSeenReach } from "@/services/user/account-visibility";
import { getPlatformGroupsModel } from "@/services/user/groups-model";
import { platformGroupService } from "@/services/user/platform-group-service";
import { getPlatformGroupListModel } from "@/services/user/platform-groups-model";
import { getAllUsersModel } from "@/services/user/users-all-model";
import { apiRoute, refuse } from "../api-route";

/** The accounts of the platform show to a signed-in person who may see them, never to an API key. */
const seesAccounts = (ctx: AuthContext) => ctx.authMethod === "session" && hasPermissionWithContext(ctx, PERMISSIONS.PLATFORM.ACCOUNTS_READ);
const OWN_SENTENCE = "seesAccounts checks the right to see the accounts of the platform, with a sentence that says so";

/** Users & Groups under Platform, the sign-in providers and the API keys. */
export function platformRoutes(app: FastifyInstance): void {
    /**
     * The Users tab: every account of the instance once, with its tenants, its group in each and its
     * platform group, from whichever tenant the viewer opens it. Never a password hash or a token.
     * Someone of a platform group of some tenants sees the people of those tenants, see `getAllUsersModel`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/platform/users",
        signedIn: OWN_SENTENCE,
        failure: "The accounts could not be loaded",
        handler: async ({ ctx }) => {
            if (!seesAccounts(ctx)) return refuse(403, "Only someone who may see the accounts of the platform sees every account.");
            return Response.json({ success: true, data: await getAllUsersModel(ctx.userId, ctx.isPlatformAdmin) });
        },
    });

    /**
     * The Groups tab: the groups of every tenant with their tenant and members, read only, from
     * whichever tenant the viewer opens it. A group is changed in its tenant. Someone of a platform
     * group of some tenants sees the groups of those tenants alone.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/platform/groups",
        signedIn: OWN_SENTENCE,
        failure: "The groups could not be loaded",
        handler: async ({ ctx }) => {
            if (!seesAccounts(ctx)) return refuse(403, "Only someone who may see the accounts of the platform sees the groups of every tenant.");
            return Response.json({ success: true, data: await getPlatformGroupsModel(ctx.userId, await accountsSeenReach(ctx)) });
        },
    });

    /**
     * The platform groups: Platform admin, built in, and the groups of the people of the MSP with
     * their rights, scope and members, and what the viewer may give.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/platform/platform-groups",
        signedIn: OWN_SENTENCE,
        failure: "The platform groups could not be loaded",
        handler: async ({ ctx }) => {
            if (!seesAccounts(ctx)) return refuse(403, "Only someone who may see the accounts of the platform sees its groups.");
            return Response.json({ success: true, data: await getPlatformGroupListModel({ id: ctx.userId, platformAdmin: ctx.isPlatformAdmin, permissions: ctx.permissions }) });
        },
    });

    /**
     * The SSO tab: the providers with who is linked through each, never the client secret, for a
     * signed-in person who may see the sign-in providers of the platform or the settings of the
     * instance. Whoever reads the settings through their group of the home tenant, without a platform
     * group, sees every provider of every tenant, as on an install of one tenant before platform
     * groups. Someone of a platform group sees those of the platform and of the tenants it reaches,
     * whichever of the two rights they hold, every one for a platform admin and a platform group of
     * all tenants. The people beside them are only those whose accounts the viewer may see
     * (`accountsSeenReach`), none but their own without the right to see the accounts of the platform,
     * and only a platform admin, who alone changes the providers, gets the groups new people can start
     * in.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/sso-providers",
        requires: [PERMISSIONS.PLATFORM.SIGN_IN_READ, PERMISSIONS.SETTINGS.READ],
        failure: "The sign-in providers could not be loaded",
        handler: async ({ ctx }) => {
            // An API key gets `settings:read` from the group of its owner in the home tenant, see `ownerPermissionsIn`.
            if (ctx.authMethod !== "session") return refuse(403, "The sign-in providers are shown to a signed-in person only.");
            const reach = !ctx.platformGroup && hasPermissionWithContext(ctx, PERMISSIONS.SETTINGS.READ) ? "all" : await platformGroupService.reachOf(ctx.userId);
            return Response.json({ success: true, data: await getSsoProvidersModel(ctx.isPlatformAdmin, { reach, peopleReach: await accountsSeenReach(ctx), viewerId: ctx.userId }) });
        },
    });

    /** The API keys tab: every key with its owner and what it may do right now. Never a secret or a hash. */
    apiRoute(app, {
        method: "GET",
        url: "/api/api-keys",
        requires: PERMISSIONS.API_KEYS.READ,
        failure: "The API keys could not be loaded",
        handler: async ({ ctx }) => {
            // The page asks for a tenant first, All tenants would mix the lists of every tenant.
            tenantOf(ctx);
            return Response.json({ success: true, data: await getApiKeysModel({ id: ctx.userId, superAdmin: ctx.isPlatformAdmin, permissions: ctx.permissions }) });
        },
    });

    /** The panel of one key: the runs it started, who made it and when it was last rotated. */
    apiRoute(app, {
        method: "GET",
        url: "/api/api-keys/:id",
        requires: PERMISSIONS.API_KEYS.READ,
        failure: "The key could not be loaded",
        handler: async ({ ctx, params }) => {
            // A key belongs to the tenant it was made in, so All tenants opens none, like the list.
            tenantOf(ctx);
            const data = await getApiKeyDetails(params.id);
            return data ? Response.json({ success: true, data }) : refuse(404, "The key no longer exists");
        },
    });
}
