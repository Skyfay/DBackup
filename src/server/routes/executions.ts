import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AuthContext } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { CANCEL_PERMISSIONS, mayCancelRun } from "@/lib/auth/run-cancel-rule";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { ConflictError, NotFoundError } from "@/lib/logging/errors";
import { auditService } from "@/services/audit-service";
import { cancelAuditEntries, cancelRun, runTypeOf, type CancelResult } from "@/services/history/run-cancel";
import { getRunStatus } from "@/services/history/run-status";
import { apiRoute, refuse } from "../api-route";

const GONE = "Execution not found";

/**
 * Notes a cancel that went through: a run of a job on the job, any other run, like a restore or a
 * customer's run of a backup of a shared database, on what it is of. The viewer's own log keeps it,
 * and a customer's cancel that stopped the run of the server's tenant is noted in that tenant's log too.
 */
async function logCancel(ctx: AuthContext, result: CancelResult) {
    for (const entry of cancelAuditEntries(result)) {
        const resource = entry.resource === "JOB" ? AUDIT_RESOURCES.JOB : AUDIT_RESOURCES.BACKUP;
        if (entry.tenantId) {
            // The log of another tenant, without the API key of the customer, which that tenant does not know.
            await auditService.log(ctx.userId, AUDIT_ACTIONS.UPDATE, resource, entry.details, entry.resourceId, { tenantId: entry.tenantId });
        } else {
            await auditService.logFor(ctx, AUDIT_ACTIONS.UPDATE, resource, entry.details, entry.resourceId);
        }
    }
}

/** One run, for scripts that start a job and wait for it, and for the pages that watch one. */
export function executionRoutes(app: FastifyInstance): void {
    apiRoute(app, {
        method: "GET",
        url: "/api/executions/:id",
        requires: PERMISSIONS.HISTORY.READ,
        query: z.object({ includeLogs: z.string().optional() }),
        failure: "The status of the run could not be read.",
        handler: async ({ params, query }) => {
            try {
                return Response.json({ success: true, data: await getRunStatus(params.id, { includeLogs: query.includeLogs === "true" }) });
            } catch (error: unknown) {
                if (error instanceof NotFoundError) return refuse(404, GONE);
                throw error;
            }
        },
    });

    /**
     * Cancels a run that runs or waits. Whoever may start a run of its type cancels it, see
     * `mayCancelRun`: a backup with `jobs:execute`, a restore with `storage:restore`.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/executions/:id/cancel",
        // Nobody without any right to cancel learns whether a run exists.
        requires: CANCEL_PERMISSIONS,
        failure: "The run could not be cancelled.",
        handler: async ({ ctx, params }) => {
            let result: CancelResult;
            try {
                if (!mayCancelRun(ctx, await runTypeOf(params.id))) return refuse(403, "Forbidden");
                result = await cancelRun(params.id);
            } catch (error: unknown) {
                if (error instanceof NotFoundError) return refuse(404, GONE);
                // A run that has finished already. Earlier versions answer this with 400, so it stays.
                if (error instanceof ConflictError) return refuse(400, error.message);
                throw error;
            }
            await logCancel(ctx, result);
            return Response.json({ success: true, message: result.message });
        },
    });
}
