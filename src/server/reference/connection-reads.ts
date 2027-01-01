import { z } from "zod";

import { found, moment, object, type RouteNotes } from "./describe";
import { HealthCheckEntry } from "./schemas/connection-reads";

export const connectionReadsNotes = {
    "POST /adapters/:id/ssh-host-key": {
        tag: "Adapters",
        id: "trustSshHostKey",
        title: "Trust SSH Host Key",
        text: `
            Trusts the host key the SSH server of the connection presents now, when its fingerprint
            is the one sent. DBackup pins the key of an SSH server on the first connect and refuses
            a server that presents another one, so this is how a reinstalled server is accepted.
            Needs the write permission of the adapter type.
        `,
        body: {
            fingerprint: { description: "The fingerprint of the key to trust, as the failed test showed it", example: "SHA256:i/c1atPNRStBTDutcRTeVHLTAIuqx5IvlY4j7lJwjV0" },
        },
        answers: {
            200: { text: "The key is trusted", schema: found(object({ fingerprint: z.string().nullable(), previous: z.string().nullable() })) },
            400: "No fingerprint was sent, or the server presents another key than the one sent",
            403: true,
            404: true,
        },
    },

    "DELETE /adapters/:id/ssh-host-key": {
        tag: "Adapters",
        id: "forgetSshHostKey",
        title: "Forget SSH Host Key",
        text: `
            Forgets the pinned host key of the connection. The next successful connect pins the key
            the server presents then. Needs the write permission of the adapter type.
        `,
        answers: {
            200: { text: "The key is forgotten", schema: found(object({ previous: z.string().nullable() })) },
            403: true,
            404: true,
        },
    },

    "GET /adapters/:id/databases": {
        tag: "Adapters",
        id: "listAdapterDatabases",
        title: "List Databases",
        text: "Fetch available database names from a saved database source.",
        answers: {
            200: { text: "Database list", schema: object({
                success: z.boolean(),
                databases: z.array(z.string()).meta({ example: ["mydb", "app_production", "analytics"] }),
            }) },
            404: true,
        },
    },

    "POST /adapters/:id/restore-target": {
        tag: "Adapters",
        id: "checkRestoreTargets",
        title: "Check Restore Targets",
        text: "Says where a restore into a SQLite or Firebird connection would write, without writing anything: what the caller may do with the files of the connection, and for each database what lies at its target. It follows the rules of the restore itself, so a target the restore would refuse carries a `problem`.",
        access: "`storage:restore` and `sources:view`",
        body: {
            databases: "Empty asks only for the rights.",
            "databases[].originalName": "The database in the backup",
            "databases[].targetPath": "In place of `targetName`, see `databaseMapping` of the restore",
        },
        answers: {
            200: { text: "The rights and the targets", schema: found(object({
                rights: object({
                    anyPath: z.boolean().describe("Any path, rather than the saved databases and a new name beside them"),
                    onThisServer: z.boolean().describe("The files are on the server DBackup runs on, where only a platform admin picks a path."),
                    inContainer: z.boolean().describe("DBackup runs in a container, so a path on this server is one inside it."),
                    login: z.string().nullable().describe("The SSH login new files belong to"),
                }),
                targets: z.array(object({
                    originalName: z.string(),
                    state: z.enum(["saved", "new", "unsaved", "unchecked"]).optional(),
                    path: z.string().optional(),
                    database: z.string().nullish().describe("The database of the connection at this path"),
                    newFolders: z.array(z.string()).optional(),
                    size: z.int().nullish().describe("Bytes of a file there now that the connection does not save, null for every other target."),
                    usedBy: z.array(z.string()).optional().describe("Other connections that back up this file"),
                    problem: z.string().optional().describe("Why the restore would refuse it, in place of the fields above"),
                    taken: z.boolean().optional().describe("Another file has that name already"),
                })),
            })) },
            404: true,
        },
    },

    "GET /adapters/:id/health-history": {
        tag: "Adapters",
        id: "getHealthHistory",
        title: "Health Check History",
        text: "Returns health check history and uptime statistics for a database source or storage destination.",
        query: {
            limit: "Maximum entries to return",
            from: { description: "Filter from this date (ISO 8601)", format: "date-time", type: "string" },
        },
        answers: {
            200: { text: "Health history", schema: object({
                history: z.array(HealthCheckEntry).describe("The latest checks, newest first."),
                stats: object({
                    uptime: z.number().meta({ description: "Uptime percentage", example: 99.5 }),
                    avgLatency: z.number().meta({ description: "Average latency in ms", example: 42 }),
                    totalChecks: z.int().meta({ example: 1440 }),
                    maxLatency: z.int(),
                }),
                since: moment().nullable().describe("When the status of the newest check began, also when that lies before the listed checks."),
                lastPassedAt: moment().nullable().describe("The newest check that passed, however long ago."),
            }) },
            403: true,
            404: true,
        },
    },

    "GET /adapters/:id/version-history": {
        tag: "Adapters",
        id: "getVersionHistory",
        title: "Version History",
        text: "Returns detected database version/edition changes over time for a database source.",
        query: {
            limit: "Maximum entries to return",
        },
        answers: {
            200: { text: "Version history", schema: object({
                success: z.boolean(),
                history: z.array(object({
                    id: z.string(),
                    previousVersion: z.string().nullable(),
                    newVersion: z.string().meta({ example: "8.0.35" }),
                    edition: z.string().nullable().meta({ example: "MySQL Community Server" }),
                    detectedAt: moment(),
                })),
            }) },
        },
    },
} satisfies RouteNotes;
