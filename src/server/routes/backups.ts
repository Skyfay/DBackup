import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { tenantOf } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { configBackupRefusal } from "@/lib/server/config-backup-guard";
import { logProbe } from "@/services/adapters/probe-audit";
import { auditService } from "@/services/audit-service";
import { findDestinationPath } from "@/services/sharing/destination-access";
import { backupAuditDetails, destinationAuditName } from "@/services/storage/backup-audit";
import { readCopyVerification, startCopyVerification } from "@/services/storage/copy-verification";
import { storageExplorerPlanService } from "@/services/storage/explorer-plan-service";
import { storageExplorerService } from "@/services/storage/explorer-service";
import { userService } from "@/services/user/user-service";
import { apiRoute, BackupPathSchema, firstIssue, refuse } from "../api-route";

registerAdapters();

const PATH_REQUIRED = "The path of a backup is required";

/** The id of a tenant, as `tenant` names it. */
const TENANT_ID = /^[A-Za-z0-9_-]{1,200}$/;

/** What the Backups page shows over every destination, and the check of several copies. */
export function backupRoutes(app: FastifyInstance): void {
    /** Every destination and every job with its numbers, for the pickers and tabs of the Backups page. */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/explorer",
        requires: PERMISSIONS.STORAGE.READ,
        failure: "Failed to load the backups",
        handler: async () => Response.json({ success: true, data: await storageExplorerService.getIndex() }),
    });

    /** Every backup of every job, newest first, each with its copies at every destination. The page filters them by job and by destination. */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/explorer/runs",
        requires: PERMISSIONS.STORAGE.READ,
        failure: "Failed to load the backups",
        handler: async () => Response.json({ success: true, data: await storageExplorerService.getBackups() }),
    });

    /**
     * What the schedule of every job plans for the next days, with the full backups and what the
     * retention removes after each run, and the days whose runs did not start. For the timeline of
     * the Backups tab.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/explorer/plan",
        requires: PERMISSIONS.STORAGE.READ,
        failure: "Failed to load the plan",
        handler: async () => Response.json({ success: true, data: await storageExplorerPlanService.getPlan() }),
    });

    /**
     * One backup by the `?path=` its run recorded, with its copies, its job, its chain and every
     * destination. The run is null when no destination holds the backup anymore.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/explorer/backup",
        requires: PERMISSIONS.STORAGE.READ,
        query: z.object({ path: z.string() }),
        invalid: PATH_REQUIRED,
        failure: "Failed to load the backup",
        handler: async ({ query }) => Response.json({ success: true, data: await storageExplorerService.getBackup(query.path) }),
    });

    /**
     * The run that made one backup while History still has it, or null. The details of a backup ask for
     * it when they open. In All tenants `tenant` names the tenant of the backup, since two tenants can
     * hold a backup of the same path. Inside a tenant every run is of that tenant anyway, so `tenant`
     * counts only there.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/explorer/execution",
        requires: PERMISSIONS.STORAGE.READ,
        query: z.object({ path: z.string(), tenant: z.string().optional() }),
        invalid: PATH_REQUIRED,
        failure: "Failed to load the run",
        handler: async ({ ctx, query: { path, tenant } }) => {
            if (tenant && !TENANT_ID.test(tenant)) return refuse(400, "Invalid query parameters");
            return Response.json({ success: true, data: await storageExplorerService.getExecution(path, ctx.allTenants && tenant ? tenant : null) });
        },
    });

    /**
     * Compares the listed destinations with the storage in the background, for Check now. Answers at
     * once with the destinations being listed, the page asks for the result until they are done. The
     * audit log notes the destinations a listing started for as `storage_check`.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/explorer/refresh",
        requires: PERMISSIONS.STORAGE.READ,
        body: z.object({ destinationIds: z.array(z.string().min(1)).min(1).max(200) }),
        invalid: "Name the destinations to check",
        failure: "The destinations could not be checked",
        handler: async ({ ctx, body }) => {
            // In a tenant, All tenants only reads and starts no listing of every destination.
            tenantOf(ctx);
            const listing = await storageExplorerService.checkNow(body.destinationIds);
            // The listings run in the background, so the entry notes the destinations they started for.
            if (listing.length > 0) {
                const names = (await Promise.all(listing.map((id) => destinationAuditName(id)))).filter((name): name is string => name !== null);
                await logProbe(ctx, "storage_check", { names }, true);
            }
            return Response.json({ success: true, data: { listing } });
        },
    });

    /**
     * Checks copies of a backup against their checksums, one after the other in one run in History.
     * Answers with the run at once, which `GET` then follows. Whoever may see the backups checks them,
     * in one tenant, since each check keeps its result in the `.meta.json` of the copy, and the audit
     * log gets an entry per copy.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/storage/verify-copies",
        requires: PERMISSIONS.STORAGE.READ,
        body: z.object({ copies: z.array(z.object({ destinationId: z.string().min(1), file: BackupPathSchema })).min(1).max(50) }),
        invalid: firstIssue,
        gone: "Destination not found",
        failure: "The copies could not be checked. The log of DBackup has the details.",
        handler: async ({ ctx, body: { copies } }) => {
            const tenantId = tenantOf(ctx);
            // Every copy in the tenant's view of its destination, the way the download reads it, before
            // the run starts and anything is noted.
            for (const copy of copies) await findDestinationPath(copy.destinationId, copy.file, tenantId);
            // A configuration backup is read only by a platform admin with a session, its check too,
            // which downloads it and notes the result in its sidecar.
            for (const copy of copies) {
                const configBackup = await configBackupRefusal(ctx, copy.destinationId, copy.file);
                if (configBackup) return configBackup;
            }

            const startedBy = (await userService.nameOf(ctx.userId)) ?? "Manual";
            const { executionId } = await startCopyVerification(copies, startedBy);
            for (const copy of copies) {
                await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.BACKUP, {
                    action: "verify",
                    ...(await backupAuditDetails(copy.destinationId, copy.file)),
                    executionId,
                }, copy.destinationId);
            }
            return Response.json({ success: true, data: { executionId } });
        },
    });

    /** Where a check of copies stands: the run and every copy with its state and download progress. */
    apiRoute(app, {
        method: "GET",
        url: "/api/storage/verify-copies",
        requires: PERMISSIONS.STORAGE.READ,
        query: z.object({ executionId: z.string() }),
        invalid: "Missing executionId",
        failure: "The copies could not be checked. The log of DBackup has the details.",
        handler: async ({ query }) => {
            const verification = await readCopyVerification(query.executionId);
            return verification ? Response.json({ success: true, data: verification }) : refuse(404, "No check of copies with this id");
        },
    });
}
