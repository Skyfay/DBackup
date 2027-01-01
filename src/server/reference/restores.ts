import { z } from "zod";

import { object, type RouteNotes } from "./describe";
import { KEY_REQUIRED } from "./schemas/common";

export const restoresNotes = {
    "POST /storage/:id/restore": {
        tag: "Storage Explorer",
        id: "restoreBackup",
        title: "Restore Backup",
        text: `
            Start an asynchronous restore process. Poll the returned \`executionId\` to track progress.

            - \`privilegedAuth\` provides elevated credentials for \`CREATE DATABASE\` permissions.
            - A version guard prevents restoring newer dump formats to older database servers.
            - \`databaseMapping\` allows renaming databases during multi-DB restores.
            - The databases of SQLite and Firebird are files. \`storage:restore\` overwrites the databases the connection saves, and adds a SQLite file under a new name in the folder of one of them. Any other \`targetPath\`, and a file that is there and that the connection does not save, also needs \`sources:write\`, else it answers \`403\`. A SQLite file on the server DBackup runs on takes another path only from a platform admin signed in with a session, never from an API key.
            - A connection whose setting Restore target is switched off answers \`400\`.
            - A restore over databases of a shared server that customers hold now needs \`overwriteCustomerDatabases: true\`, else it answers \`400\`. The audit entry names those customers.
        `,
        access: "`storage:restore`. A configuration backup, a file in `config-backups/` or one whose `.meta.json` says `sourceType: SYSTEM`, answers `403` unless a platform admin is signed in with a session, never for an API key. Its restore goes through Settings.",
        body: {
            file: { description: "Backup file path", example: "backups/mydb_2025-01-15.sql.gz.enc" },
            scope: { description: "Which half of a combined (database + directory) archive to restore. Omitting `databaseMapping` or `directoryMapping` means \"restore all of them\", so a restore that should leave one half untouched has to say so here.", default: "all" },
            targetSourceId: "Target database adapter ID. Required whenever the restore includes at least one database - so not for a directory-only backup, nor at `scope: files`.",
            targetDatabaseName: "Override target DB name (single-DB backups). For SQLite a file name without a folder, for Firebird a saved database or a whole path, which follows the rules of `targetPath`.",
            databaseMapping: z.union([z.record(z.string(), z.string()), z.array(object({
                originalName: z.string(),
                targetName: z.string().optional().describe("Defaults to originalName. For SQLite a file name without a folder."),
                targetPath: z.string().optional().meta({ description: "SQLite and Firebird only, in place of `targetName`: the absolute path of the file to restore into, without `.` or `..` folders. Missing folders are created for SQLite, Firebird needs the folder to exist.", example: "/data/restore/shop.db" }),
                selected: z.boolean().optional(),
            }))]).meta({ description: "Which databases to restore and under which names. Either an object of renames, `{ \"old_name\": \"new_name\" }`, which restores exactly the databases it names, or a list of entries where only entries with `selected: true` are restored. Omit it to restore every database in the backup.", example: { old_db: "new_db" } }),
            directoryMapping: z.array(object({
                entryId: z.string().describe("Directory source id from the archive index"),
                targetConfigId: z.string().describe("Storage connection to restore into"),
                targetPath: z.string(),
                selected: z.boolean(),
                paths: z.array(z.string()).optional().describe("Paths to restore, relative to the source. Left out, the whole source."),
            })).describe("Which directory sources to restore and where to. A source that is restored needs an entry here, without one it fails."),
            excludePatterns: "Patterns whose matching files are skipped",
            profileIdOverride: "Vault profile to open the backup with, when the one it names does not fit",
            privilegedAuth: "Elevated credentials for CREATE DATABASE permissions",
            overwriteCustomerDatabases: { description: "Confirms that the restore overwrites databases of a shared server that customers hold now. Without `true` such a restore answers `400` before anything touches the server. Without a `databaseMapping` or `targetDatabaseName` the restore writes every database of the backup, so it asks as soon as a customer holds any database of the server.", default: false, type: "boolean" },
            overwriteUnsavedFiles: { description: "SQLite and Firebird only. Confirms that the restore replaces a file that is there and that the connection does not save. A Firebird path that is no saved database always needs it, since Firebird does not tell whether a file is there. Without `true` such a restore answers `400` before anything starts.", default: false, type: "boolean" },
            addToConnection: { description: "SQLite and Firebird only. Adds the new files to the connection once the restore is done, so its jobs can back them up. A SQLite file that was there before is not added. Needs the same rights as a change of the connection.", default: false, type: "boolean" },
        },
        answers: {
            202: { text: "Restore started", schema: object({
                success: z.boolean(),
                executionId: z.string(),
                message: z.string().meta({ example: "Restore started" }),
                providerExecutionId: z.string().optional(),
            }) },
            404: true,
        },
    },

    "POST /storage/:id/restore-files": {
        tag: "Storage Explorer",
        id: "restoreArchiveFiles",
        title: "Restore or Download Archive Contents",
        text: `
            Reads files and database dumps out of a seekable archive, fetching only the selected entries from the destination where it supports byte ranges.

            With \`target.kind\` set to \`download\` the selection is streamed back. Exactly one entry in \`databases\` and no \`selections\` returns that database dump on its own, decrypted and decompressed. Anything else returns a \`.tar.gz\`, and sending neither \`selections\` nor \`databases\` returns the complete snapshot. With \`prepare: true\` the response is a token instead of the bytes, to be fetched with \`GET\` on the same path.

            The other targets write files back into a storage destination. Database dumps can only be downloaded.

            A token of \`prepare\` is collected only by a request of the same tenant and the same API key.
        `,
        access: "`storage:download` for a download, `storage:restore` otherwise. A configuration backup, a file in `config-backups/` or one whose `.meta.json` says `sourceType: SYSTEM`, answers `403` unless a platform admin is signed in with a session, never for an API key.",
        body: {
            file: { description: "Backup file path", example: "backups/shared-mysql-01/nightly_2026-09-16.tar" },
            selections: "Files to include, per directory source. An entry without paths means that whole source.",
            "selections[].src": "Directory source id from the archive index",
            databases: { description: "Database dumps to include, by name. Download targets only.", example: ["customer_shop_prod"] },
            "target.kind": { enum: ["download", "origin", "storage"] },
            "target.configId": "Storage destination, for kind `storage`",
            "target.basePath": "Path within that destination, for kind `storage`",
            dryRun: "Resolve the selection and report its size without reading anything",
            prepare: "Return a token for a `GET` download instead of the bytes",
            profileIdOverride: "Vault profile to open the backup with",
        },
        answers: {
            200: { text: "The selection as a single dump or a `.tar.gz`, or JSON for `dryRun`, `prepare` and storage targets", file: ["application/octet-stream", "application/gzip"], schema: object({
                success: z.boolean().describe("False when a file could not be written back"),
                message: z.string().optional(),
                data: object({
                    fileCount: z.int().optional(),
                    databaseCount: z.int().optional(),
                    totalBytes: z.int().describe("Plaintext bytes across the selected files and dumps"),
                    fullDownload: z.boolean().optional().describe("The archive is fetched whole, because the destination cannot serve ranges"),
                    output: z.enum(["dump", "tar"]).optional().describe("Whether a download of this selection is a single dump or a `.tar.gz`"),
                    token: z.string().optional().describe("For `prepare`, collects the download"),
                    fileName: z.string().optional().meta({ example: "nightly_2026-09-16_customer_shop_prod.sql" }),
                    restored: z.int().optional().describe("For a storage target, how many files were written back"),
                    failed: z.array(object({ path: z.string(), error: z.string() })).optional(),
                }),
            }) },
            400: "Invalid request, or `databases` combined with a storage target",
            404: true,
            422: KEY_REQUIRED,
        },
    },

    "GET /storage/:id/restore-files": {
        tag: "Storage Explorer",
        id: "collectArchiveDownload",
        title: "Collect Prepared Download",
        text: "Streams a download prepared with `prepare: true`. The token belongs to the session or API key that created it and expires after 5 minutes.",
        required: ["token"],
        query: { token: "The `data.token` of the prepared download" },
        answers: {
            200: { text: "The prepared dump or `.tar.gz`", file: "application/octet-stream" },
            404: true,
            410: "Token expired or unknown",
        },
    },
} satisfies RouteNotes;
