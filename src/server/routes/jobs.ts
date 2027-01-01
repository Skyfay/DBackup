import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { hasPermissionWithContext } from "@/lib/auth/access-control";
import { PERMISSIONS, TRASH_ADMIN_PERMISSION } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { BULK_REQUEST_LIMIT, summarizeBulkResult } from "@/lib/core/bulk";
import { DeleteQuery, PERMANENT_DELETE_REFUSED, isPermanent } from "@/lib/core/delete-mode";
import { JobBodySchema, idList, parseJobBody, textList, type JobBody } from "@/lib/core/job-body";
import { auditService } from "@/services/audit-service";
import { changedNames, jobNames } from "@/services/audit/record-names";
import { jobAuditName, jobAuditSnapshot, jobChangeDetails } from "@/services/jobs/job-audit";
import { getJobList } from "@/services/jobs/job-list-service";
import { jobService } from "@/services/jobs/job-service";
import { apiRoute, refuse } from "../api-route";

const BulkJobsSchema = z.object({
    action: z.enum(["delete", "enable", "disable"]),
    ids: z.array(z.string()).min(1).max(BULK_REQUEST_LIMIT),
    /** A delete skips Recently deleted. */
    permanently: z.boolean().optional(),
});

const LABELS = {
    delete: { verb: "delete", verbPast: "deleted", noun: "job" },
    enable: { verb: "enable", verbPast: "enabled", noun: "job" },
    disable: { verb: "pause", verbPast: "paused", noun: "job" },
} as const;

/** The destinations of a body as the service takes them. */
const destinationsOf = (destinations: NonNullable<JobBody["destinations"]>) => destinations.map((destination, index) => ({
    configId: destination.configId,
    priority: destination.priority ?? index,
    retention: destination.retention ? JSON.stringify(destination.retention) : "{}",
    retentionPolicyId: destination.retentionPolicyId ?? null,
}));

/** The directory sources of a body as the service takes them, undefined for a body without them. */
const sourcesOf = (sources: JobBody["sources"]) => sources?.map((source, index) => ({
    configId: source.configId,
    priority: source.priority ?? index,
    path: source.path,
    excludePatterns: textList(source.excludePatterns),
    excludePatternPresetIds: idList(source.excludePatternPresetIds) ?? [],
    // Only when it really is a boolean, never turned into "do not stop anything". A new job then
    // takes the default of the column, and a saved one keeps what was chosen.
    ...(typeof source.stopContainers === "boolean" ? { stopContainers: source.stopContainers } : {}),
}));

/** The jobs themselves, made, changed, copied and deleted. */
export function jobRoutes(app: FastifyInstance): void {
    /** Every job. */
    apiRoute(app, {
        method: "GET",
        url: "/api/jobs",
        requires: PERMISSIONS.JOBS.READ,
        failure: "Failed to fetch jobs",
        handler: async () => Response.json(await getJobList()),
    });

    /** A new job. `parseJobBody` checks the body: an object where an id belongs is a write of its own for Prisma. */
    apiRoute(app, {
        method: "POST",
        url: "/api/jobs",
        requires: PERMISSIONS.JOBS.WRITE,
        body: z.unknown(),
        readsBody: JobBodySchema,
        failure: "The job could not be created. The log of DBackup has the details.",
        handler: async ({ ctx, body: sent }) => {
            const body = parseJobBody(sent);
            const { name, schedule, destinations } = body;
            if (!name || !schedule || !destinations || destinations.length === 0) return refuse(400, "Missing required fields (name, schedule, destinations)");

            const job = await jobService.createJob({
                name,
                schedule,
                sourceId: body.sourceId || undefined,
                databases: Array.isArray(body.databases) ? body.databases : [],
                destinations: destinationsOf(destinations),
                sources: sourcesOf(body.sources),
                notificationIds: body.notificationIds,
                notificationTemplateIds: idList(body.notificationTemplateIds),
                enabled: body.enabled,
                encryptionProfileId: body.encryptionProfileId ?? undefined,
                compression: body.compression,
                pgCompression: body.pgCompression,
                notificationEvents: body.notificationEvents,
                namingTemplateId: body.namingTemplateId ?? null,
                schedulePresetId: body.schedulePresetId ?? null,
                skipVerification: body.skipVerification ?? false,
                backupMode: body.backupMode ?? "FULL",
                fullEveryDays: body.fullEveryDays ?? 7,
                verifyByHash: body.verifyByHash ?? false,
            });
            await auditService.logFor(ctx, AUDIT_ACTIONS.CREATE, AUDIT_RESOURCES.JOB, { name: job.name }, job.id);
            return Response.json(job, { status: 201 });
        },
    });

    /** Changes a job. What the body leaves out stays as it is. */
    apiRoute(app, {
        method: "PUT",
        url: "/api/jobs/:id",
        requires: PERMISSIONS.JOBS.WRITE,
        body: z.unknown(),
        readsBody: JobBodySchema,
        failure: "The job could not be saved. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body: sent }) => {
            const body = parseJobBody(sent);
            const before = await jobAuditSnapshot(id);
            const job = await jobService.updateJob(id, {
                name: body.name,
                schedule: body.schedule,
                enabled: body.enabled,
                // Null clears the source like the empty text, which the service reads as no source.
                sourceId: body.sourceId === null ? "" : body.sourceId,
                databases: Array.isArray(body.databases) ? body.databases : undefined,
                destinations: body.destinations && destinationsOf(body.destinations),
                sources: sourcesOf(body.sources),
                notificationIds: body.notificationIds,
                notificationTemplateIds: idList(body.notificationTemplateIds),
                // Null clears the key like the empty text, which the service stores as no key.
                encryptionProfileId: body.encryptionProfileId === null ? "" : body.encryptionProfileId,
                compression: body.compression,
                pgCompression: body.pgCompression,
                notificationEvents: body.notificationEvents,
                namingTemplateId: body.namingTemplateId,
                schedulePresetId: body.schedulePresetId,
                skipVerification: body.skipVerification,
                backupMode: body.backupMode,
                fullEveryDays: body.fullEveryDays,
                verifyByHash: body.verifyByHash,
            });
            const after = await jobAuditSnapshot(id);
            await auditService.logFor(ctx, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.JOB, before && after ? { ...jobChangeDetails(before, after) } : { name: job.name }, id);
            return Response.json(job);
        },
    });

    /** Deletes a job into Recently deleted, unless `?permanently=true`, which needs the right to change the settings too. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/jobs/:id",
        query: DeleteQuery,
        requires: PERMISSIONS.JOBS.WRITE,
        failure: "The job could not be deleted. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, query }) => {
            const permanently = isPermanent(query);
            if (permanently && !hasPermissionWithContext(ctx, TRASH_ADMIN_PERMISSION)) return refuse(403, PERMANENT_DELETE_REFUSED);
            // The deleted row still names the job, which is all the entry needs of it.
            const deleted = await jobService.deleteJob(id, { permanently, by: ctx.userId });
            await auditService.logFor(ctx, AUDIT_ACTIONS.DELETE, AUDIT_RESOURCES.JOB, { name: deleted.name, ...(permanently ? { permanently: true } : {}) }, id);
            return Response.json({ success: true });
        },
    });

    /** A copy of a job, under `name` from the body when there is one. */
    apiRoute(app, {
        method: "POST",
        url: "/api/jobs/:id/clone",
        requires: PERMISSIONS.JOBS.WRITE,
        // A request without a body is fine.
        body: z.object({ name: z.string().optional() }).optional(),
        failure: "The job could not be copied. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, body }) => {
            const copy = await jobService.cloneJob(id, body?.name?.trim() || undefined);
            const originalName = await jobAuditName(id);
            await auditService.logFor(ctx, AUDIT_ACTIONS.CREATE, AUDIT_RESOURCES.JOB, { name: copy.name, ...(originalName ? { clonedFromName: originalName } : {}) }, copy.id);
            return Response.json(copy, { status: 201 });
        },
    });

    /**
     * Applies one action to several jobs. A POST rather than a DELETE because it carries an action
     * and a body, and a body on DELETE is inconsistently supported across clients and proxies.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/jobs/bulk",
        // One check for the batch, since every item takes the same verb.
        requires: PERMISSIONS.JOBS.WRITE,
        body: BulkJobsSchema,
        invalid: "Invalid request body",
        failure: "The bulk action failed. The log of DBackup has the details.",
        handler: async ({ ctx, body: { action, ids, permanently = false } }) => {
            if (action === "delete" && permanently && !hasPermissionWithContext(ctx, TRASH_ADMIN_PERMISSION)) return refuse(403, PERMANENT_DELETE_REFUSED);

            // Read first, a deleted job is gone afterwards.
            const names = await jobNames(ids);
            const result = action === "delete"
                ? await jobService.deleteJobs(ids, { permanently, by: ctx.userId })
                : await jobService.setJobsEnabled(ids, action === "enable");

            // One audit entry for the batch. N entries would bury the signal that actually
            // matters, that somebody removed nine jobs in a single gesture.
            await auditService.logFor(ctx, action === "delete" ? AUDIT_ACTIONS.DELETE : AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.JOB, {
                bulk: true,
                action,
                requested: ids.length,
                succeeded: result.succeeded.length,
                failed: result.failed.length,
                names: changedNames(result.succeeded, names),
                ...(action === "delete" && permanently ? { permanently: true } : {}),
            });

            // A failed item is not a failed request, so this stays 200 with success true and
            // the per-item outcomes in the payload.
            return Response.json({ success: true, data: result, message: summarizeBulkResult(result, LABELS[action]) });
        },
    });
}
