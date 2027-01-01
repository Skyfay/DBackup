import { z } from "zod";

import { moment, object } from "../describe";

export const ExecutionStatus = z.enum(["Pending", "Running", "Success", "Failed", "Partial", "Cancelled"]).meta({ id: "ExecutionStatus", description: `
    - \`Pending\` - Queued, waiting for an execution slot
    - \`Running\` - Currently executing
    - \`Success\` - Completed successfully
    - \`Failed\` - Execution failed
    - \`Partial\` - Some destinations succeeded, others failed
    - \`Cancelled\` - Cancelled by a user before or during execution
` });

export const ExecutionDetail = object({
    id: z.string(),
    jobId: z.string().nullable(),
    jobName: z.string().nullable(),
    type: z.enum(["Backup", "Restore"]),
    status: ExecutionStatus,
    progress: z.int().nullable(),
    stage: z.string().nullable().meta({ description: "Current pipeline stage", example: "Uploading" }),
    startedAt: moment(),
    endedAt: moment().nullable(),
    duration: z.number().describe("Duration in seconds"),
    size: z.int().nullable().describe("Backup size in bytes"),
    path: z.string().nullable(),
    error: z.string().nullable().describe("Last error message of a failed run, read from its log. Null once data retention removed the log."),
    logsPurgedAt: moment().nullable().describe("When data retention removed the log of this run. `logs` is an empty array from then on."),
    logs: z.array(z.record(z.string(), z.unknown())).optional().describe("Log entries (only if `includeLogs=true`)"),
}).meta({ id: "ExecutionDetail" });
