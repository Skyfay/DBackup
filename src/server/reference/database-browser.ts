import { z } from "zod";

import { object, type RouteNotes } from "./describe";
import { ErrorAnswer, FieldErrors } from "./schemas/common";
import { ColumnInfo, DatabaseInfo, TableInfo } from "./schemas/database-browser";

export const databaseBrowserNotes = {
    "POST /adapters/database-stats": {
        tag: "Connection Testing",
        id: "getDatabaseStats",
        title: "Database Statistics",
        text: `
            Fetches database size and table count information. Provide either \`sourceId\` (existing adapter) or \`adapterId\` + \`config\` (ad-hoc connection).

            Needs \`sources:view\`. A \`config\` runs as it comes, with a host and a login of the caller's choosing, so it
            also needs the right to change connections of the kind of the adapter (\`sources:write\` for a database)
            and a tenant, never All tenants. A saved \`sourceId\` needs no more.
        `,
        body: {
            adapterId: "Required if no `sourceId`",
            config: "Required if no `sourceId`",
            sourceId: "Existing source adapter ID (alternative)",
        },
        answers: {
            200: { text: "Database statistics", schema: object({
                success: z.boolean(),
                databases: z.array(DatabaseInfo),
                serverVersion: z.string().optional().meta({ example: "8.0.35" }),
                serverEdition: z.string().optional().meta({ example: "MySQL Community Server" }),
            }) },
            403: "The caller lacks the read permission, or sends `adapterId` and `config` without the right to change connections of that kind or from All tenants",
            404: true,
        },
    },

    "POST /adapters/database-tables": {
        tag: "Connection Testing",
        id: "listDatabaseTables",
        title: "List Tables",
        text: `
            Lists tables/collections inside a database for a given source. Provide either
            \`sourceId\` (existing adapter) or \`adapterId\` + \`config\` (ad-hoc connection).

            Needs \`sources:read\`. A \`config\` runs as it comes, so it also needs the right to change connections
            of the kind of the adapter (\`sources:write\` for a database) and a tenant, never All tenants.
        `,
        body: {
            sourceId: "Existing source adapter ID (alternative to adapterId + config)",
            adapterId: "Required if no `sourceId`",
            config: "Required if no `sourceId`",
            database: { example: "app_production" },
        },
        answers: {
            200: { text: "Table list", schema: object({ success: z.boolean(), tables: z.array(TableInfo) }) },
            403: "The caller lacks the read permission, or sends `adapterId` and `config` without the right to change connections of that kind or from All tenants",
            404: true,
        },
    },

    "POST /adapters/database-table-data": {
        tag: "Connection Testing",
        id: "getDatabaseTableData",
        title: "Get Table Data",
        text: `
            Returns paginated row data from a table or collection for a given source. Provide
            either \`sourceId\` (existing adapter) or \`adapterId\` + \`config\` (ad-hoc connection).

            Needs \`sources:read\`. A \`config\` runs as it comes, so it also needs the right to change connections
            of the kind of the adapter (\`sources:write\` for a database) and a tenant, never All tenants.
        `,
        body: {
            sourceId: "Existing source adapter ID (alternative to adapterId + config)",
            adapterId: "Required if no `sourceId`",
            config: "Required if no `sourceId`",
            search: "Optional text search term",
            searchColumn: "Restrict search to this column",
        },
        answers: {
            200: { text: "Paginated table row data", schema: object({
                success: z.boolean(),
                rows: z.array(z.record(z.string(), z.unknown())),
                totalCount: z.int().describe("Total row/document count for the table (used for pagination)."),
                columns: z.array(ColumnInfo).describe("Column definitions. For schemaless adapters (MongoDB, Redis) derived dynamically."),
            }) },
            400: { text: "The body is not valid, with `errors`, or the connection is not allowed", schema: ErrorAnswer.extend({ errors: FieldErrors.optional() }) },
            403: "The caller lacks the read permission, or sends `adapterId` and `config` without the right to change connections of that kind or from All tenants",
            404: true,
        },
    },
} satisfies RouteNotes;
