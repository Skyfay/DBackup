import { z } from "zod";

import { moment, object } from "../describe";
import { JobListItem } from "./jobs";

export const ScheduleLoad = object({
    timezone: z.string().meta({ description: "The scheduler time zone every schedule is read in", example: "Europe/Zurich" }),
    slots: z.int().meta({ description: "How many runs the queue takes at once, the Max Concurrent Jobs setting", example: 1 }),
    jobs: z.array(object({
        id: z.string(),
        name: z.string(),
        schedule: z.string().meta({ description: "The effective cron expression, the preset's when the job follows one", example: "0 3 * * *" }),
        presetId: z.string().nullable(),
        estimatedMs: z.int().meta({ description: "The average length of the job's recent finished runs, one minute without any", example: 360000 }),
    })).describe("Every enabled job with a schedule"),
}).meta({ id: "ScheduleLoad" });

export const JobTimeline = object({
    now: moment(),
    from: moment().describe("A week before now, the oldest run included"),
    to: moment().describe("A week after now, the last planned run included"),
    slots: z.int().meta({ description: "How many runs the queue takes at once, the Max Concurrent Jobs setting", example: 1 }),
    estimates: z.record(z.string(), z.int()).meta({ description: "The usual length of a run per job ID in milliseconds, from its recent finished runs", example: { a1b2c3: 1440000 } }),
    failing: z.array(z.string()).describe("Jobs whose newest outcome failed"),
    runs: z.array(object({
        id: z.string(),
        jobId: z.string(),
        status: z.enum(["Success", "Failed", "Partial", "Cancelled", "Running", "Pending"]).describe("Success, Failed, Partial, Cancelled, Running or Pending."),
        startedAt: moment().describe("When it started, or when it was queued while it is Pending"),
        endedAt: moment().nullable(),
        stage: z.string().nullable(),
        progress: z.int().nullable(),
        expectedStart: moment().nullable().describe("For a run that runs or waits, when it is expected to start"),
        expectedEnd: moment().nullable(),
        waitsFor: z.array(z.string()).describe("For a run that waits, the jobs whose runs hold the slots"),
    })).describe("Runs that ran, run or wait in the queue, oldest first"),
    planned: z.array(object({
        jobId: z.string(),
        due: moment().describe("When the schedule starts it"),
        start: moment().describe("When the queue is expected to start it, later than due while it waits for a slot"),
        end: moment(),
        waitsFor: z.array(z.string()),
    })).describe("The runs the schedules plan, soonest first"),
    truncated: z.array(z.string()).describe("Jobs that run more often than every five minutes, whose plan stops early"),
    names: z.record(z.string(), z.string()).optional().describe("The names of the jobs runs wait for, by job ID"),
    otherTenants: z.array(object({ from: moment(), to: moment(), count: z.int() })).optional().describe("How many runs of other tenants run or wait while a run of this tenant does, which the queue takes beside them. Left out in All tenants, which lists every run."),
}).meta({ id: "JobTimeline" });

export const NamedCount = object({ count: z.int(), names: z.array(z.string()) }).meta({ id: "NamedCount", description: "How many jobs, with the names of the first three" });

export const JobPage = object({
    rows: z.array(JobListItem),
    total: z.int().describe("Jobs under the search and the filters"),
    counts: object({ all: z.int(), attention: z.int(), running: z.int(), paused: z.int() }).describe("How many jobs each quick filter holds, of every job"),
    tenants: z.record(z.string(), z.int()).optional().describe("Jobs of each tenant under the search and the quick filter, only in All tenants"),
    stats: object({
        total: z.int(),
        paused: z.int(),
        runs: object({ succeeded: z.int(), partial: z.int(), failed: z.int() }).describe("How the last 12 runs of every job ended"),
        failed: NamedCount,
        partial: NamedCount,
        next: object({ at: moment(), name: z.string() }).nullable().describe("The job that runs next on its schedule."),
        running: object({ count: z.int(), jobs: z.array(object({ name: z.string(), progress: z.int().nullable() })) }).describe("The jobs that run now, the first few with how far they got."),
        waiting: z.int().describe("Jobs whose run waits for a slot of the queue"),
    }).describe("The numbers above the list, of every job"),
    live: z.boolean().describe("Whether a run of any job runs or waits now"),
}).meta({ id: "JobPage" });

export const JobRunHistory = object({
    runs: z.array(object({
        id: z.string().describe("Execution ID"),
        status: z.enum(["Pending", "Running", "Success", "Partial", "Failed", "Cancelled"]),
        startedAt: moment(),
        endedAt: moment().nullable(),
        size: z.int().nullable().describe("Bytes stored by the run"),
    })).describe("The latest runs, oldest first"),
    successRate: object({ succeeded: z.int(), total: z.int(), partial: z.int(), failed: z.int() }).describe("Finished runs of the last 30 days and how many of them succeeded"),
    lastSuccess: object({ at: moment(), size: z.int().nullable() }).nullable(),
}).meta({ id: "JobRunHistory" });
