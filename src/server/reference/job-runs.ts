import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { JobPage, JobRunHistory, JobTimeline, ScheduleLoad } from "./schemas/job-runs";

export const jobRunsNotes = {
    "POST /jobs/:id/run": {
        tag: "Jobs",
        id: "triggerJob",
        title: "Trigger Job",
        text: `
            Manually trigger a backup job execution. The job is added to the execution queue.
            If the max concurrent jobs limit is reached, it will remain in \`Pending\` status until a slot is available.

            Use the returned \`executionId\` to poll execution status via the Executions endpoint.
        `,
        body: {
            lock: { description: "When `true`, the created backup is immediately written with `locked: true`\nin its metadata sidecar file. Locked backups are excluded from all retention\npolicies and must be unlocked manually in the Storage Explorer.", example: true },
        },
        answers: {
            200: { text: "Job queued", schema: object({
                success: z.boolean(),
                executionId: z.string().meta({ example: "clx1abc..." }),
                message: z.string().meta({ example: "Job queued successfully" }),
            }) },
            404: true,
        },
    },

    "GET /jobs/schedules": {
        tag: "Jobs",
        id: "getJobSchedules",
        title: "Get Job Schedules",
        text: "Returns the schedules of the enabled jobs with how long a run of each usually takes, how many runs the queue takes at once and the scheduler's time zone. The schedule picker uses it to warn before runs would have to wait for a free slot.",
        answers: {
            200: { text: "Schedules and queue slots", schema: found(ScheduleLoad) },
        },
    },

    "GET /jobs/timeline": {
        tag: "Jobs",
        id: "getJobTimeline",
        title: "Get Job Timeline",
        text: "Returns the runs of every job a week back and the runs its schedule plans a week ahead. A run that runs or waits in the queue and every planned run come with when the queue is expected to start and end it and which jobs hold the slots while it waits. The Timeline and Upcoming views of the Jobs page cut their range from it.",
        answers: {
            200: { text: "Runs and plan of every job", schema: found(JobTimeline) },
        },
    },

    "GET /jobs/list": {
        tag: "Jobs",
        id: "listJobPage",
        title: "List Jobs by Page",
        text: "One page of the jobs of the Jobs page, newest first, as `GET /jobs` lists them, with how many jobs each quick filter holds and the numbers above the list of every job. The server searches, filters and counts the jobs, so a page reads only the jobs it shows. With `id` it reads those jobs whatever the search, the filters and the page, like the one a link opens.",
        query: {
            filter: "A quick filter. `attention` keeps the jobs whose last finished run failed or missed a copy, `running` those with a run that runs or waits now.",
            search: "Part of the name of the job, in any case",
            order: "The newest first and names from A unless given",
            tenant: "ID of a tenant, for a session in All tenants, which lists the jobs of every tenant. Inside a tenant, and for an API key, which acts in its tenant, the filter is ignored.",
            id: "ID of a job to read whatever the other parameters",
        },
        answers: {
            200: { text: "One page of jobs", schema: found(JobPage) },
            400: "Invalid query parameters",
        },
    },

    "GET /jobs/:id/runs": {
        tag: "Jobs",
        id: "getJobRuns",
        title: "Get Job Runs",
        text: "Returns the latest 30 runs of a job with their length and size, its success rate over the last 30 days and its last successful run.",
        answers: {
            200: { text: "Run history of the job", schema: found(JobRunHistory) },
        },
    },
} satisfies RouteNotes;
