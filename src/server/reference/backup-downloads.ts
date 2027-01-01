import type { RouteNotes } from "./describe";
import { KEY_REQUIRED } from "./schemas/common";

export const backupDownloadsNotes = {
    "GET /storage/:id/download": {
        tag: "Storage Explorer",
        id: "downloadBackup",
        title: "Download Backup",
        text: "Downloads a backup file. Optionally decrypts the file if it was encrypted.",
        access: "`storage:download`. A configuration backup, a file in `config-backups/` or one whose `.meta.json` says `sourceType: SYSTEM`, answers `403` unless a platform admin is signed in with a session, never for an API key.",
        required: ["file"],
        query: {
            // Only the page collects a prepared file with it.
            token: false,
            file: "Backup file path",
            decrypt: { description: "Auto-decrypt the file", default: true },
            database: "For a decrypted download of a seekable archive, the database dump to download",
            profileIdOverride: "Vault profile to open the backup with, when the one it names does not fit",
        },
        answers: {
            200: { text: "Binary file stream", file: "application/octet-stream", headers: { "Content-Disposition": "`attachment` with the name of the file" } },
            400: "The path is empty, starts with `/` or `\\` or has a `..` part, also between backslashes or behind `%` escapes. Every route under `/storage` that reads a backup by its path answers the same.",
            404: true,
            422: KEY_REQUIRED,
        },
    },
} satisfies RouteNotes;
