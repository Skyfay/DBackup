import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { Execution, RunPage } from "./schemas/history";

export const historyNotes = {
    "GET /history": {
        tag: "History",
        id: "listHistory",
        title: "List Execution History",
        text: `
            One page of the executions, newest first, including job name. Without a query these are the last 100. \`type\`, \`status\` and \`trigger\` may repeat to match any of their values.

            Execution logs are **not** part of this response. Fetch them per execution from
            \`GET /executions/{id}?includeLogs=true\`.
        `,
        query: {
            page: { description: "Page to return", default: 1 },
            pageSize: { description: "Executions per page", default: 100, maximum: 100 },
            scope: { description: "Only backups and restores with `activity`, only the system tasks with `system`", default: "all" },
            type: "Filter by type",
            status: "Filter by status",
            trigger: "Filter by what started it",
            search: "Finds the name of the job or the type",
            facets: { description: "Adds `facets`, the count of every value of each filter under the other filters", default: false },
        },
        answers: {
            200: { text: "Execution history", schema: object({
                executions: z.array(Execution),
                total: z.int().describe("Executions on all pages"),
                page: z.int(),
                pageSize: z.int(),
                facets: object({
                    type: z.record(z.string(), z.int()),
                    status: z.record(z.string(), z.int()),
                    trigger: z.record(z.string(), z.int()),
                }).optional().describe("With `facets=true`, how many executions each value of `type`, `status` and `trigger` has"),
                systemTimezone: z.string().meta({ description: "IANA timezone this instance formats timestamps in", example: "Europe/Zurich" }),
            }) },
        },
    },

    "GET /history/runs": {
        tag: "History",
        id: "listRuns",
        title: "List Runs",
        text: "One page of the runs of the History page: backups, restores and system tasks, newest first, with the count beside every filter, the options of the Job and Started by filters and the numbers of the last 30 days. Every filter may repeat to match any of its values.",
        query: {
            type: "Type of the run, like `Backup`, `Restore` or a system task",
            status: { items: { type: "string", enum: ["Pending", "Running", "Success", "Partial", "Failed", "Cancelled"] } },
            job: "ID of a job",
            by: "Who started the run, `schedule`, `manual:<person>`, `api:<key name>` or `none`",
            tenant: "ID of a tenant, for a session in All tenants, which lists the runs of every tenant. Inside a tenant, and for an API key, which acts in its tenant, every run is of that tenant and the filter is ignored.",
        },
        answers: {
            200: { text: "One page of runs", schema: found(RunPage) },
            400: "Invalid query parameters",
        },
    },
} satisfies RouteNotes;
