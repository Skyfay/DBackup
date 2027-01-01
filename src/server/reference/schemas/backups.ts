import { z } from "zod";

import { moment, object } from "../describe";

export const ExplorerDestination = object({
    id: z.string(),
    name: z.string(),
    adapterId: z.string(),
    airGapped: z.boolean().describe("Connected only now and then"),
    checksNatively: z.boolean().optional().describe("Checks a backup by its own checksum, without a download"),
    listedAt: moment().nullable().describe("When the listing was last compared with the storage. Null while it could not be listed at all."),
    listError: z.string().nullable().describe("Why the last listing failed, the cached list still counts"),
    listing: z.boolean().describe("A listing runs in the background right now"),
    health: object({
        status: z.enum(["ONLINE", "DEGRADED", "OFFLINE"]),
        checkedAt: moment().nullable(),
        error: z.string().nullable(),
        latencyMs: z.int().nullable().describe("How long the last check took, in milliseconds."),
        answeredAt: moment().nullable().describe("When one that does not answer now last did"),
    }).describe("The connection check that runs every minute, which tells whether the storage answers now. `DEGRADED` is a check or two that failed, `OFFLINE` three and more in a row."),
    count: z.int().describe("Backups in the listing"),
    size: z.int().describe("Bytes of those backups"),
    growth: z.int().nullable().describe("How much the stored size changed in the last 7 days, in bytes"),
    alerts: object({
        usageSpike: object({ enabled: z.boolean(), percent: z.number(), active: z.boolean() }),
        storageLimit: object({ enabled: z.boolean(), bytes: z.int(), active: z.boolean() }),
        missingBackup: object({ enabled: z.boolean(), hours: z.int(), active: z.boolean() }),
    }).describe("What the alerts of the destination watch, and which of them fire right now."),
    tenantId: z.string().optional().describe("The tenant of the destination, which the lists show and open it in while they hold every tenant."),
    provider: z.string().optional().describe("The tenant that shares the destination with this one, whose backups on it are the only ones listed. Absent for an own destination. See src/services/sharing/."),
}).meta({ id: "ExplorerDestination" });

export const ExplorerJob = object({
    key: z.string().describe("The ID of a job, or a key of its own for the other kinds"),
    kind: z.enum(["deleted", "job", "none", "system"]).describe("`deleted` is a job that is gone while its backups are not, `none` files that name no job, `system` the configuration backups"),
    name: z.string(),
    jobId: z.string().nullable().describe("The id of the job, also for a deleted one when its backups carry it."),
    sourceType: z.string().nullable().describe("Adapter of the database source, null for a job with folders only"),
    sourceName: z.string().nullable(),
    hasFolders: z.boolean().describe("Whether the job backs up folders, which is what can make it incremental."),
    incremental: z.boolean(),
    configuredDestinationIds: z.array(z.string()).describe("Where the job writes now, in its upload order"),
    destinationIds: z.array(z.string()).describe("Every destination that holds a backup of it or should"),
    runs: z.int().describe("Distinct backups, copies at two destinations count once"),
    size: z.int().describe("Bytes of every copy at every destination"),
    newest: moment().nullable(),
    oldest: moment().nullable(),
    failedChecks: z.int(),
    missingCopies: z.int(),
    locked: z.int(),
    retention: z.record(z.string(), z.string()).describe("The retention policy of each destination as JSON, by destination ID"),
    tenantId: z.string().optional().describe("The tenant of the job. Backups without an existing job belong to the tenant of the destinations that hold them."),
}).meta({ id: "ExplorerJob" });

export const ExplorerIndex = object({ destinations: z.array(ExplorerDestination), jobs: z.array(ExplorerJob) }).meta({ id: "ExplorerIndex" });
