import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { getAuthContext, hasPermissionWithContext } from "@/lib/auth/access-control";
import { consumeSharedDownloadToken, markTokenUsed } from "@/lib/auth/download-tokens";
import { PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { requestHeaders } from "@/lib/server/request-headers";
import { tempFileDownloadResponse } from "@/lib/server/temp-file-response";
import { findDomainProvider } from "@/services/auth/login-page-service";
import { searchRecords } from "@/services/search/search-service";
import type { ConnectionType, SearchScope } from "@/services/search/search-types";
import { accountsSeenReach } from "@/services/user/account-visibility";
import { getAutoRedirectOnJobStart } from "@/services/user/preference-service";
import { apiRoute, refuse } from "../api-route";

/** What belongs to no page of its own: the search in the header, the login page, the own preferences and a handed over download. */
export function generalRoutes(app: FastifyInstance): void {
    /**
     * The records the global search finds, `?q=` by name. Each kind is searched only while the viewer
     * may open the page that lists it, the jobs with jobs:read, their backups with storage:read, the
     * connections by the permission of their tab, the databases of the servers with sources:view, the
     * runs with history:read, the people, groups and API keys by the permission of their tab, in All
     * tenants the people with platform-accounts:read, the groups of the tenants whose people the viewer
     * sees and no API keys, the templates with templates:read, the encryption keys with vault:read and
     * the saved logins with vault:read and credentials:read.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/search",
        signedIn: "each kind is searched by its own right, and someone who may see none of them gets no hits",
        query: z.object({ q: z.string().default("") }),
        failure: "The search failed",
        handler: async ({ ctx, query: { q } }) => {
            const can = (permission: Permission) => hasPermissionWithContext(ctx, permission);
            const connections: ConnectionType[] = [
                ...(can(PERMISSIONS.SOURCES.VIEW) ? ["database" as const] : []),
                ...(can(PERMISSIONS.DESTINATIONS.READ) ? ["storage" as const] : []),
                ...(can(PERMISSIONS.NOTIFICATIONS.READ) ? ["notification" as const] : []),
            ];
            const scope: SearchScope = {
                jobs: can(PERMISSIONS.JOBS.READ),
                backups: can(PERMISSIONS.STORAGE.READ),
                runs: can(PERMISSIONS.HISTORY.READ),
                databases: can(PERMISSIONS.SOURCES.VIEW),
                connections,
                // In All tenants a person opens on the accounts of the platform, which need their own right.
                users: ctx.allTenants ? can(PERMISSIONS.PLATFORM.ACCOUNTS_READ) : can(PERMISSIONS.USERS.READ),
                groups: can(PERMISSIONS.GROUPS.READ),
                // The API keys tab lists the keys of one tenant, All tenants has none to open them in.
                apiKeys: !ctx.allTenants && can(PERMISSIONS.API_KEYS.READ),
                templates: can(PERMISSIONS.TEMPLATES.READ),
                keys: can(PERMISSIONS.VAULT.READ),
                // The saved logins open on the Credentials tab of the Vault, the same rule as `/api/vault/credentials`.
                credentials: can(PERMISSIONS.VAULT.READ) && can(PERMISSIONS.CREDENTIALS.READ),
            };

            // A platform admin in All tenants searches every tenant, each hit with its tenant. An account of
            // no tenant finds nothing, like someone who may see nothing.
            if (!ctx.tenantId && !ctx.allTenants) return Response.json({ success: true, data: { hits: [] } });
            if (!ctx.allTenants) return Response.json({ success: true, data: { hits: await searchRecords(q, scope, ctx.tenantId) } });
            // In All tenants the groups of the tenants whose people the viewer sees, none without the right to see them.
            const reach = await accountsSeenReach(ctx);
            if (reach !== "all" && reach.length === 0) scope.groups = false;
            return Response.json({ success: true, data: { hits: await searchRecords(q, scope, null, reach) } });
        },
    });

    /**
     * `?token=` hands a customer the dump of a database on a shared server that `downloadSharedBackup`
     * pulled out of the backup. The address carries the token alone, so the customer never learns the
     * destination of the server's tenant it came from. Like the download of a destination, the token
     * holds once, for five minutes, for the user, the tenant and the API key, or none, that asked for
     * it, and the temp file goes once it was sent. The download was noted in the audit log when it was
     * prepared.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/shared/download",
        requires: PERMISSIONS.STORAGE.DOWNLOAD,
        query: z.object({ token: z.string().optional() }),
        failure: "The download failed.",
        handler: async ({ ctx, query: { token } }) => {
            // Only a request like the one that asked for it collects it, so a session's never with an API key of the same user.
            const claim = token && ctx.tenantId ? consumeSharedDownloadToken(token, ctx.userId, { tenantId: ctx.tenantId, apiKeyId: ctx.apiKeyId }) : null;
            if (!token || !claim) return refuse(410, "This download has expired. Start it again.");
            markTokenUsed(token);
            return tempFileDownloadResponse(claim.localFile.tempFile, claim.localFile.fileName, claim.localFile.contentType);
        },
    });

    /** Whether starting a job opens its run, a preference of the caller alone. */
    apiRoute(app, {
        method: "GET",
        url: "/api/user/preferences",
        open: "it reads only the own preference, and answers the default without a session",
        failure: "The preference could not be read",
        handler: async () => {
            const ctx = await getAuthContext(await requestHeaders());
            const autoRedirectOnJobStart = ctx ? await getAutoRedirectOnJobStart(ctx.userId).catch(() => true) : true;
            return Response.json({ autoRedirectOnJobStart });
        },
    });

    /**
     * Which sign-in provider the domain of an email goes to, for the login page while someone types.
     * It answers for one domain at a time with the name and logo of the provider and never a tenant,
     * so the page does not list every customer's domain to whoever opens it. The domain comes in the
     * body, kept out of logs of addresses, and the mutation rate limit slows down anyone guessing
     * domains. better-auth's own sign-in answers the same question for an email.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/login/provider",
        open: "nobody is signed in on the login page",
        body: z.object({ domain: z.string().trim().min(1).max(253) }),
        invalid: "Invalid request",
        failure: "The provider could not be looked up",
        handler: async ({ body }) => Response.json({ success: true, data: { provider: await findDomainProvider(body.domain) } }),
    });
}
