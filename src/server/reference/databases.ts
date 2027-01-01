import { found, type RouteNotes } from "./describe";
import { DatabaseOverview, DatabasePage } from "./schemas/databases";

export const databasesNotes = {
    "GET /databases": {
        tag: "Database Explorer",
        id: "listDatabases",
        title: "List Databases",
        text: "Every database of every database connection as DBackup last read them, with the servers they live on. The jobs that back each database up and its last backup come along for a caller with `jobs:read`. `GET /databases/list` reads them a page at a time, like the Databases tab.",
        answers: {
            200: { text: "Servers, databases and jobs", schema: found(DatabaseOverview) },
        },
    },

    "GET /databases/list": {
        tag: "Database Explorer",
        id: "listDatabasePage",
        title: "List Databases by Page",
        text: "One page of the databases of the Database Explorer, biggest first, with how many databases each value of a filter leaves under the other filters, the numbers of every database and every server for the filters. The server searches, filters, sorts and counts the databases, so a page reads the versions of its servers and the schedules of their jobs alone. Every filter may repeat to match any of its values. The jobs, the Job filter and the last backups come along for a caller with `jobs:read`.",
        query: {
            search: "Part of the name of the database, in any case",
            server: "ID of a database connection",
            engine: "The adapter of the server, like `postgres`",
            job: "ID of a job that backs it up, `none` for the databases in no job",
            state: "`backed-up` is in an enabled job, `never` in a job without a kept backup yet, `unread` on a server whose databases were not read",
            tenant: "ID of a tenant, for a session in All tenants, which lists the databases of every tenant. Inside a tenant, and for an API key, the filter is ignored.",
        },
        answers: {
            200: { text: "One page of databases", schema: found(DatabasePage) },
            400: "Invalid query parameters",
        },
    },
} satisfies RouteNotes;
