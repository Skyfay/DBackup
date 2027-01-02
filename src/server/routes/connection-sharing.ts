import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { tenantOf } from "@/lib/auth/access-control";
import { configBackupTargetResponse } from "@/lib/server/config-backup-target-guard";
import { SEE_SHARING_PERMISSION, SHARE_PERMISSION } from "@/lib/tenant/sharing";
import { AssignmentRuleSchema } from "@/lib/tenant/tenant-schemas";
import { connectionShareService, ShareChangeError, UNCONFIRMED_LOSS } from "@/services/sharing/connection-shares";
import { logShareChange } from "@/services/sharing/share-audit";
import { logDatabasesAssigned, logRuleAdded, logRuleRemoved } from "@/services/tenant/assignment-audit";
import { databaseAssignmentService } from "@/services/tenant/database-assignments";
import { platformGroupService } from "@/services/user/platform-group-service";
import { apiCaller, apiRoute, firstIssue } from "../api-route";

const SOURCE_GONE = "Database source not found";

const ShareSchema = z.object({
    /** Every other tenant, the ones made later too. */
    allTenants: z.boolean(),
    /** The tenants that get it while `allTenants` is false. */
    tenantIds: z.array(z.string().min(1).max(200)).max(1000),
    /** A destination: a job of a customer writes to it only with a key of its Vault. */
    encryptedOnly: z.boolean().default(false),
    /** An email channel: each customer names its own recipients. */
    ownRecipients: z.boolean().default(true),
    /** A tenant that loses the connection loses its backups or its links to it, which needs this. */
    confirmed: z.boolean().default(false),
});

const AssignmentsSchema = z.object({
    assignments: z.array(z.object({
        database: z.string().trim().min(1).max(200),
        /** The tenant the database belongs to, null to take it back. */
        tenantId: z.string().min(1).max(200).nullable(),
        /** ISO date the customer's backups start, now when left out. */
        validFrom: z.coerce.date().optional(),
    })).min(1).max(500),
});

/**
 * What a tenant shares with others: its destinations and channels, and the databases of its
 * servers. Someone of a platform group of some tenants, and their key, gives to and takes from the
 * tenants it reaches only. A change happens in the tenant of the connection, All tenants only reads.
 */
export function connectionSharingRoutes(app: FastifyInstance): void {
    /** Who gets a destination or a notification channel, how each uses it, and the tenants the caller may share it with. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/share",
        requires: [SEE_SHARING_PERMISSION, SHARE_PERMISSION],
        failure: "The sharing could not be read",
        handler: async ({ ctx, params }) => {
            // A connection belongs to one tenant, All tenants would find none.
            tenantOf(ctx);
            return Response.json({ success: true, data: await connectionShareService.view(params.id, await platformGroupService.reachOf(ctx.userId)) });
        },
    });

    /**
     * Sets who gets a destination or a channel: every other tenant or the ones named, nobody with an
     * empty list. A tenant that loses a destination loses its backups on it, and one that loses a
     * channel every link to it, so without `confirmed` the answer is 409 with what each would lose.
     */
    apiRoute(app, {
        method: "PUT",
        url: "/api/adapters/:id/share",
        requires: SHARE_PERMISSION,
        body: ShareSchema,
        invalid: firstIssue,
        failure: "The sharing could not be saved",
        handler: async ({ ctx, params: { id }, body: { confirmed, ...settings } }) => {
            tenantOf(ctx);
            // Customers of the destination of the configuration backup would write their backups beside it.
            const locked = await configBackupTargetResponse(ctx, { connectionIds: [id] });
            if (locked) return locked;

            const reach = await platformGroupService.reachOf(ctx.userId);
            if (!confirmed) {
                // A destination or a channel alike, with what each tenant loses of it.
                const before = await connectionShareService.view(id, reach);
                const losing = await connectionShareService.losing(id, settings, reach);
                if (losing.length > 0) {
                    const error = UNCONFIRMED_LOSS[before.kind].replace("Confirm it first.", "Send confirmed to go on.");
                    return Response.json({ success: false, error, message: error, data: { losing } }, { status: 409 });
                }
            }
            try {
                const result = await connectionShareService.save(id, settings, { confirmed, reach });
                await logShareChange(apiCaller(ctx), id, result, settings);
                return Response.json({ success: true, data: { gained: result.gained, lost: result.losses.map((loss) => ({ name: loss.name, backups: loss.backups, jobs: loss.jobs.length })) } });
            } catch (error: unknown) {
                // The tenants that lost it before the storage stopped answering are told all the same.
                if (error instanceof ShareChangeError) await logShareChange(apiCaller(ctx), id, error.change, { allTenants: false });
                throw error;
            }
        },
    });

    /**
     * The databases of a shared server with the tenant each belongs to, the assignments and the rules,
     * for whoever may see the shared databases: a session, or an API key made in a tenant that shares, see
     * `keyPlatformPermissions`. `customers` lists the tenants the caller may give a database to, those
     * the platform group of the person or of the owner of the key reaches, and a tenant beyond it holds
     * as `TENANT_BEYOND_REACH`, without its id and its name.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/database-assignments",
        requires: [SEE_SHARING_PERMISSION, SHARE_PERMISSION],
        gone: SOURCE_GONE,
        failure: "The assignments could not be read",
        handler: async ({ ctx, params }) => Response.json({ success: true, data: await databaseAssignmentService.forSource(params.id, new Date(), await platformGroupService.reachOf(ctx.userId)) }),
    });

    /**
     * Gives databases of a shared server to tenants, many at once, for a hosting panel that creates
     * them. A null tenant takes a database back.
     */
    apiRoute(app, {
        method: "PUT",
        url: "/api/adapters/:id/database-assignments",
        requires: SHARE_PERMISSION,
        body: AssignmentsSchema,
        invalid: firstIssue,
        gone: SOURCE_GONE,
        failure: "The databases could not be assigned",
        handler: async ({ ctx, params: { id }, body }) => {
            tenantOf(ctx);
            const changes = body.assignments.map((entry) => ({ databaseName: entry.database, tenantId: entry.tenantId, validFrom: entry.validFrom }));
            const result = await databaseAssignmentService.assign(id, changes, ctx.userId, new Date(), await platformGroupService.reachOf(ctx.userId));
            if (result.changed > 0) await logDatabasesAssigned(apiCaller(ctx), id, changes, result.tenants);
            return Response.json({ success: true, data: { changed: result.changed } });
        },
    });

    /**
     * The rules of a shared server that give its databases away by their name, the ended ones too,
     * which still decide the backups of their time.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/database-assignments/rules",
        requires: [SEE_SHARING_PERMISSION, SHARE_PERMISSION],
        failure: "The rules could not be read",
        handler: async ({ ctx, params }) => {
            const { rules } = await databaseAssignmentService.forSource(params.id, new Date(), await platformGroupService.reachOf(ctx.userId));
            return Response.json({ success: true, data: rules });
        },
    });

    /**
     * Adds a rule: every database of the server whose name matches the pattern goes to the tenant,
     * unless an assignment by name or a rule of a higher priority holds it.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/:id/database-assignments/rules",
        requires: SHARE_PERMISSION,
        body: AssignmentRuleSchema,
        invalid: firstIssue,
        failure: "The rule could not be added",
        handler: async ({ ctx, params: { id }, body }) => {
            tenantOf(ctx);
            const rule = await databaseAssignmentService.addRule(id, body, new Date(), await platformGroupService.reachOf(ctx.userId));
            await logRuleAdded(apiCaller(ctx), id, rule);
            return Response.json({ success: true, data: rule }, { status: 201 });
        },
    });

    /** Ends a rule. The backups made while it gave a database stay with its customer, like after an ended assignment. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/adapters/:id/database-assignments/rules/:ruleId",
        requires: SHARE_PERMISSION,
        failure: "The rule could not be removed",
        handler: async ({ ctx, params: { id, ruleId } }) => {
            tenantOf(ctx);
            const removed = await databaseAssignmentService.removeRule(id, ruleId, new Date(), await platformGroupService.reachOf(ctx.userId));
            await logRuleRemoved(apiCaller(ctx), id, removed);
            return Response.json({ success: true });
        },
    });
}
