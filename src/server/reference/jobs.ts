import { z } from "zod";

import type { RouteNote, RouteNotes } from "./describe";
import { BulkResponse, SuccessResponse } from "./schemas/common";
import { Job, JobListItem } from "./schemas/jobs";

/** The fields of a job, the same for a new one and a change. */
const JOB_FIELDS = {
    name: { example: "Daily MySQL Backup" },
    schedule: { description: "Cron expression", example: "0 2 * * *" },
    sourceId: "Database source adapter ID, null for a job that only backs up folders",
    databases: { description: "Specific databases to back up, empty for all of them", type: "array", items: { type: "string" } },
    destinations: { minItems: 1 },
    "destinations[].configId": "Storage destination adapter ID",
    "destinations[].priority": "The order of the destinations, its place in the list without one",
    "destinations[].retention": {
        description: "Which backups this destination keeps: `simple` by their number, `smart` by hours, days, weeks, months and years",
        type: "object",
        example: { mode: "SMART", smart: { daily: 7, weekly: 4, monthly: 12, yearly: 2 } },
    },
    "destinations[].retentionPolicyId": "A retention template instead of `retention`",
    sources: "The folders the job backs up",
    "sources[].configId": "Directory source adapter ID",
    "sources[].path": "The folder below the one of the connection, empty for all of it",
    "sources[].excludePatterns": { description: "Patterns whose matching files are left out", type: "array", items: { type: "string" } },
    "sources[].excludePatternPresetIds": { description: "Exclude templates whose patterns apply too", type: "array", items: { type: "string" } },
    "sources[].stopContainers": { description: "Docker volumes only. Stops the containers that use the volume while it is read", type: "boolean" },
    notificationIds: "Notification channel IDs",
    notificationTemplateIds: { description: "Notification templates, which take the place of `notificationIds` and `notificationEvents`", type: "array", items: { type: "string" } },
    notificationEvents: { description: "After which results the channels are told, joined with `|`", example: "PARTIAL|FAILED" },
    encryptionProfileId: "The key that encrypts the backups, null for none",
    compression: { enum: ["NONE", "GZIP", "BROTLI"] },
    pgCompression: { description: "Native PostgreSQL dump compression, empty for the default", example: "ZSTD:3" },
    namingTemplateId: "The naming template of the files, null for the default",
    schedulePresetId: "A schedule template whose schedule the job follows instead of its own",
    skipVerification: "Leaves the backups of the job out of the integrity check",
    backupMode: { description: "Incremental backups are for folders, a database is always dumped whole", enum: ["FULL", "INCREMENTAL"] },
    fullEveryDays: "For incremental backups, after how many days a full one starts a new chain",
    verifyByHash: "For incremental backups, finds changed files by their content instead of size and time",
} satisfies RouteNote["body"];

export const jobsNotes = {
    "GET /jobs": {
        tag: "Jobs",
        id: "listJobs",
        title: "List Jobs",
        text: "Returns all backup jobs, newest first, with what each one backs up, where it stores it and how it is doing. The connections a job uses come with their name, type and health only, never with their config. `GET /jobs/list` reads them a page at a time, like the Jobs page.",
        answers: {
            200: { text: "List of jobs", schema: z.array(JobListItem) },
        },
    },

    "POST /jobs": {
        tag: "Jobs",
        id: "createJob",
        title: "Create Job",
        required: ["name", "schedule", "destinations"],
        body: {
            ...JOB_FIELDS,
            enabled: { default: true },
            compression: { default: "NONE", enum: ["NONE", "GZIP", "BROTLI"] },
            backupMode: { ...JOB_FIELDS.backupMode, default: "FULL" },
            fullEveryDays: { description: JOB_FIELDS.fullEveryDays, default: 7 },
        },
        answers: {
            201: { text: "Job created", schema: Job },
            400: "A value the job refuses, like a database name no tool reads or the folder of a directory source that leaves the folder of its connection (a `..` part, also between backslashes or behind `%` escapes). `/` and an empty folder are the whole connection.",
            409: "Job with this name already exists",
        },
    },

    "POST /jobs/bulk": {
        tag: "Jobs",
        id: "bulkJobAction",
        title: "Bulk Job Action",
        text: `
            Applies one action to several jobs in a single request.

            A job that could not be processed does not fail the request. The response is always
            \`200\` with per-job outcomes in \`data\`, so a partial result is reported rather than
            discarded.
        `,
        body: {
            permanently: "A delete skips Recently deleted. Needs `tenant-settings:write`.",
        },
        answers: {
            200: { text: "Action applied, with per-job outcomes", schema: BulkResponse },
            400: "Invalid request body",
        },
    },

    "PUT /jobs/:id": {
        tag: "Jobs",
        id: "updateJob",
        title: "Update Job",
        text: "Changes a job. A field the body leaves out stays as it is.",
        body: JOB_FIELDS,
        answers: {
            200: { text: "Job updated", schema: Job },
            400: "A value the job refuses, like a database name no tool reads or the folder of a directory source that leaves the folder of its connection (a `..` part, also between backslashes or behind `%` escapes). `/` and an empty folder are the whole connection.",
            404: true,
            409: "Another job with this name already exists",
        },
    },

    "DELETE /jobs/:id": {
        tag: "Jobs",
        id: "deleteJob",
        title: "Delete Job",
        query: { permanently: { description: "`true` skips Recently deleted. Needs `tenant-settings:write`.", enum: ["true", "false"], default: "false" } },
        answers: {
            200: { text: "Job deleted", schema: SuccessResponse },
        },
    },

    "POST /jobs/:id/clone": {
        tag: "Jobs",
        id: "cloneJob",
        title: "Clone Job",
        text: `
            Creates a copy of the job with the suffix \`(Copy)\` appended to the name.
            The clone is created in a disabled state.
        `,
        body: {
            name: "Name of the copy, the name of the original with `(Copy)` without one",
        },
        answers: {
            201: { text: "Cloned job", schema: Job },
            400: "The original holds a directory source whose folder leaves the folder of its connection, saved before such a folder was refused. Edit the original first.",
            404: true,
        },
    },
} satisfies RouteNotes;
