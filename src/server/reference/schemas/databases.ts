import { z } from "zod";

import { moment, object } from "../describe";

export const ExplorerServer = object({
    id: z.string(),
    name: z.string(),
    adapterId: z.string(),
    version: z.string().nullable().describe("The version the hourly check read last"),
    versionSince: moment().nullable().describe("When the version last changed"),
    previousVersion: z.string().nullable().describe("The version before that change."),
    status: z.enum(["ONLINE", "DEGRADED", "OFFLINE"]).describe("How it answered the latest health check."),
    readAt: moment().nullable().describe("When its databases were last read"),
    readError: z.string().nullable().describe("Why the last read failed"),
    tenantId: z.string().optional().describe("The tenant the connection belongs to, which the lists show and open it in while they hold every tenant."),
}).meta({ id: "ExplorerServer", description: "A database connection, the server its databases live on." });

export const ExplorerDatabase = object({
    key: z.string().describe("`serverId/name` for a database, the server ID for an instance"),
    serverId: z.string(),
    kind: z.enum(["database", "instance"]).describe("`instance` is a Redis or Valkey server, which is backed up as a whole"),
    name: z.string().describe("The name of the database, or of the server for an instance."),
    sizeInBytes: z.int().nullable(),
    tableCount: z.int().nullable().describe("Tables of a database, null for an instance and when the server does not tell."),
    keyCount: z.int().nullable().describe("Keys of an instance, null for a database"),
    logical: z.array(object({ name: z.string(), keys: z.int() })).describe("The numbered databases of an instance that hold keys"),
    emptyLogical: z.int().describe("The numbered databases of an instance without a key"),
    jobIds: z.array(z.string()).describe("The enabled jobs that back it up"),
    lastBackup: object({
        at: moment(),
        jobId: z.string(),
        executionId: z.string(),
        size: z.int().nullable().describe("The size of the whole backup, which may hold more databases"),
        status: z.enum(["Success", "Partial"]),
    }).nullable(),
    tenantId: z.string().optional().describe("The tenant of its server, which the list shows and opens it in while it holds every tenant."),
}).meta({ id: "ExplorerDatabase" });

export const DatabaseOverview = object({
    servers: z.array(ExplorerServer),
    databases: z.array(ExplorerDatabase),
    jobs: z.array(object({
        id: z.string(),
        name: z.string(),
        serverId: z.string(),
        enabled: z.boolean(),
        databases: z.array(z.string()).nullable().describe("Null when the job backs up every database of its server"),
        schedule: z.string().nullable().describe("The schedule the scheduler reads, a preset's when the job follows one."),
    })).describe("Empty without `jobs:read`"),
    coverage: z.boolean().describe("Whether the caller may see the jobs"),
}).meta({ id: "DatabaseOverview" });

export const DatabasePage = object({
    rows: z.array(ExplorerDatabase),
    total: z.int().describe("Databases under the search and the filters"),
    servers: z.array(ExplorerServer).describe("The servers of the rows, with their versions"),
    jobs: z.array(object({
        id: z.string(),
        name: z.string(),
        serverId: z.string(),
        enabled: z.boolean(),
        databases: z.array(z.string()).nullable().describe("Null when the job backs up every database of its server, also the ones added later."),
        schedule: z.string().nullable().describe("The schedule the scheduler reads, a preset's when the job follows one."),
    })).describe("The jobs of the servers of the rows, empty without `jobs:read`"),
    coverage: z.boolean().describe("Whether the caller may see the jobs"),
    serverList: z.array(object({
        id: z.string(),
        name: z.string(),
        adapterId: z.string(),
        status: z.enum(["ONLINE", "DEGRADED", "OFFLINE"]).describe("How it answered the latest health check."),
        readAt: moment().nullable().describe("When its databases were last read in full, null before the first read."),
        readError: z.string().nullable().describe("Why the latest read failed, null after a good one."),
        tenantId: z.string().optional().describe("The tenant the connection belongs to, which the lists show and open it in while they hold every tenant."),
    })).describe("Every server, without its version"),
    jobOptions: z.array(object({ id: z.string(), name: z.string() })).describe("The enabled jobs that back up databases, for the Job filter"),
    facets: object({
        server: z.record(z.string(), z.int()),
        engine: z.record(z.string(), z.int()),
        job: z.record(z.string(), z.int()).describe("By job id, `none` for the databases in no job."),
        state: z.record(z.string(), z.int()),
        tenant: z.record(z.string(), z.int()).optional().describe("Only in All tenants"),
    }).describe("Per value of each filter, how many databases the other filters leave, a database once for each of its jobs and states"),
    summary: object({
        databases: z.int(),
        servers: z.int(),
        size: z.int().describe("The bytes of every database whose size is known."),
        unsized: z.int().describe("Databases whose server does not tell their size."),
        tables: z.int(),
        backedUp: z.int(),
        noJob: z.int(),
        noJobSize: z.int(),
        biggest: ExplorerDatabase.nullable(),
    }).describe("The numbers above the list, of every database"),
    enabledJobs: z.int().describe("How many enabled jobs back up databases."),
    keyStores: z.array(z.string()).describe("The adapters of the Redis and Valkey servers"),
}).meta({ id: "DatabasePage" });
