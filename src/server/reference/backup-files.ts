import { z } from "zod";

import { found, moment, object, type RouteNotes } from "./describe";
import { FileInfo } from "./schemas/backup-files";
import { BulkResponse, KEY_REQUIRED, SuccessResponse } from "./schemas/common";

export const backupFilesNotes = {
    "POST /storage/:id/files/bulk": {
        tag: "Storage Explorer",
        id: "bulkBackupAction",
        title: "Bulk Backup Action",
        text: `
            Deletes, locks or unlocks several backups on a destination in a single request.

            A locked backup is never deleted - it is reported in \`data.failed\` instead. An
            incremental chain can be deleted as a whole, and members are removed newest-first
            so no snapshot is left depending on one that is gone. Selecting only part of a
            chain is still refused per file. A path that is empty, starts with \`/\` or \`\\\` or has a
            \`..\` segment, also an encoded one, is refused on its own row as well.
        `,
        answers: {
            200: { text: "Action applied, with per-backup outcomes", schema: BulkResponse },
            400: "Invalid request body",
        },
    },

    "GET /storage/:id/files": {
        tag: "Storage Explorer",
        id: "listBackupFiles",
        title: "List Backup Files",
        text: "Lists all backup files in a storage destination with enriched metadata.",
        query: {
            typeFilter: "Filter by file type",
            refresh: `
                \`true\` lists the destination live with its saved login instead of the cache. Such a
                listing goes into the audit log as \`storage_check\` once it ran.
            `,
        },
        answers: {
            200: { text: "Backup file list", schema: z.array(FileInfo) },
            404: true,
        },
    },

    "DELETE /storage/:id/files": {
        tag: "Storage Explorer",
        id: "deleteBackupFile",
        title: "Delete Backup File",
        text: `
            Deletes one backup with its sidecars. The id names a destination: a directory source,
            which holds files and no backups, answers \`404\` like every route under \`/storage/{id}\`
            but \`check-path\`.
        `,
        body: {
            path: { description: "File path to delete, relative to the destination", example: "backups/mydb_2025-01-15.sql.gz.enc" },
        },
        answers: {
            200: { text: "File deleted", schema: SuccessResponse },
            400: "The path is empty, names the root, starts with `/` or `\\` or has a `..` segment, also an encoded one",
            404: true,
        },
    },

    "POST /storage/:id/analyze": {
        tag: "Storage Explorer",
        id: "analyzeBackup",
        title: "Analyze Backup",
        text: "Lists the databases, and for a seekable archive the directory sources, a backup contains. A seekable archive is answered from its index without downloading the backup.",
        access: "`storage:restore` or `storage:download`. A configuration backup, a file in `config-backups/` or one whose `.meta.json` says `sourceType: SYSTEM`, answers `403` unless a platform admin is signed in with a session, never for an API key.",
        body: {
            file: "Backup file path",
            type: "Database type hint (e.g., `mysql`)",
            profileIdOverride: "Vault profile to open the backup with, when the one it names does not fit",
        },
        answers: {
            200: { text: "Databases in backup", schema: object({
                databases: z.array(z.string()).meta({ example: ["mydb", "app_production"] }),
                databaseDetails: z.array(object({
                    name: z.string().meta({ example: "app_production" }),
                    format: z.enum(["custom", "sql", "archive", "bak", "fbk", "bacpac", "rdb", "sqlite"]),
                    size: z.int().meta({ example: 52428800 }),
                })).optional().describe("Seekable archives only. Each database with its dump format and plaintext size."),
                directories: z.array(object({
                    jobSourceId: z.string(),
                    label: z.string(),
                    fileCount: z.int(),
                    totalSize: z.int(),
                    excludePatterns: z.array(z.string()),
                    origin: object({ configId: z.string(), configName: z.string(), path: z.string() }).optional().describe("Where this source was collected from, when its JobSource still exists. Powers the \"Original location\" quick-fill in the restore dialog."),
                })).optional(),
                sourceType: z.string().optional(),
                encrypted: z.boolean().optional(),
                chain: object({ type: z.enum(["full", "incremental"]), index: z.int(), deps: z.array(z.string()) }).optional().describe("Incremental chain membership, so the dialog can explain multi-archive reads."),
            }) },
            404: true,
            422: KEY_REQUIRED,
        },
    },

    "POST /storage/:id/verify": {
        tag: "Storage Explorer",
        id: "verifyBackup",
        title: "Verify Backup Checksum",
        text: `
            Synchronously downloads (or uses native provider verification for S3, Google Drive,
            OneDrive) a backup file and validates its stored SHA-256/MD5 checksum.
        `,
        body: {
            file: { description: "Backup file path", example: "backups/mydb_2025-01-15.sql.gz.enc" },
        },
        answers: {
            200: { text: "Verification result", schema: found(object({
                status: z.enum(["failed", "passed", "no_checksum", "no_metadata", "download_error", "skipped"]),
                expectedChecksum: z.string().optional(),
                actualChecksum: z.string().optional(),
                verifiedAt: moment(),
                method: z.enum(["download", "native"]).optional().describe("How the copy was checked, for a check that got that far."),
            })) },
            404: true,
        },
    },

    "POST /storage/:id/verify-async": {
        tag: "Storage Explorer",
        id: "verifyBackupAsync",
        title: "Verify Backup Checksum (Async)",
        text: `
            Starts an asynchronous checksum verification. Poll the returned \`executionId\` (or
            \`/executions/{id}\`) to track progress, same as \`/storage/{id}/restore\`.
        `,
        body: {
            file: { description: "Backup file path", example: "backups/mydb_2025-01-15.sql.gz.enc" },
        },
        answers: {
            200: { text: "Verification started", schema: object({ success: z.boolean(), executionId: z.string() }) },
            404: true,
        },
    },

    "GET /storage/:id/history": {
        tag: "Storage Explorer",
        id: "getStorageHistory",
        title: "Storage Usage History",
        text: "Returns storage size and file count snapshots over time.",
        query: {
            days: { description: "Number of days of history", minimum: 1, maximum: 365 },
        },
        answers: {
            200: { text: "Storage history", schema: found(z.array(object({ date: z.string(), size: z.int(), count: z.int() }))) },
        },
    },
} satisfies RouteNotes;
