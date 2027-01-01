import { z } from "zod";

import { moment, object } from "../describe";
import { ExecutionStatus } from "./executions";

export const Execution = object({
    id: z.string(),
    jobId: z.string().nullable().describe("Null for system tasks, which belong to no job"),
    type: z.enum(["Backup", "Restore", "IntegrityCheck", "Verification", "System Restore"]),
    status: ExecutionStatus,
    startedAt: moment(),
    endedAt: moment().nullable(),
    path: z.string().nullable().describe("Remote path of the backup produced, when one was written"),
    metadata: z.string().nullable().describe("JSON string carrying live progress - `progress`, `stage`, `detail`"),
    triggerType: z.enum(["Manual", "Scheduler", "Api"]).nullable(),
    triggerLabel: z.string().nullable().describe("Who or what triggered the run, e.g. a user or API key name"),
    job: object({ name: z.string() }).nullable(),
}).meta({ id: "Execution", description: `
    History list entry. Carries no execution logs - see
    \`GET /executions/{id}?includeLogs=true\`.
` });

export const RunRow = object({
    id: z.string(),
    type: z.string(),
    status: z.enum(["Success", "Partial", "Failed", "Running", "Pending", "Cancelled"]),
    name: z.string(),
    sub: z.string().describe("What the run did, like \"Backup · shop, billing\""),
    adapterId: z.string().nullable().describe("The adapter of its source, null for a system task"),
    jobId: z.string().nullable(),
    startedAt: moment(),
    endedAt: moment().nullable(),
    durationMs: z.int().nullable().describe("How long a finished run took, null while it runs"),
    usualMs: z.int().nullable().describe("How long a run of its job usually takes"),
    size: z.int().nullable(),
    copies: object({
        stored: z.int(),
        total: z.int(),
        failed: z.array(z.string()).describe("The destinations that did not take the backup"),
    }).nullable(),
    note: z.string().nullable().describe("What went wrong or what it found, in a few words"),
    live: object({ stage: z.string().nullable(), percent: z.number().nullable(), detail: z.string().nullable() }).nullable().describe("The progress of a run that is running"),
    starter: object({
        key: z.string().describe("The value of the `by` filter"),
        kind: z.enum(["manual", "none", "schedule", "api"]),
        label: z.string(),
    }),
    tenantId: z.string().optional().describe("The tenant of the run"),
    someDatabases: z.literal(true).optional().describe("Set for a run of some databases of its job alone, like a backup a tenant started of a database another tenant shares with it"),
}).meta({ id: "RunRow", description: "One run as a row of the History page." });

export const RunPage = object({
    rows: z.array(RunRow),
    total: z.int().describe("Runs under the filters"),
    facets: object({
        type: z.record(z.string(), z.int()),
        status: z.record(z.string(), z.int()),
        job: z.record(z.string(), z.int()),
        starter: z.record(z.string(), z.int()),
        tenant: z.record(z.string(), z.int()).optional().describe("The runs of each tenant, only in All tenants"),
    }).describe("Per value of each filter, how many runs the other filters leave"),
    jobs: z.array(object({
        id: z.string(),
        name: z.string(),
        adapterId: z.string().nullable(),
        tenantId: z.string().optional().describe("The tenant of the job, which the Job filter groups by in All tenants."),
    })).describe("The options of the Job filter"),
    starters: z.array(object({ value: z.string(), label: z.string(), group: z.enum(["API keys", "Other", "System", "By hand"]) })).describe("The options of the Started by filter"),
    stats: object({
        total: z.int().describe("Runs in the last 30 days."),
        succeeded: z.int(),
        failed: z.int(),
        lastFailed: object({ name: z.string(), at: moment() }).nullable(),
        partial: z.int(),
        lastPartial: object({ name: z.string(), at: moment() }).nullable(),
        running: z.array(z.string()).describe("Names of the runs running now"),
        queued: z.array(z.string()).describe("Names of the runs waiting in the queue"),
    }).describe("The runs of the last 30 days"),
}).meta({ id: "RunPage" });
