import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { KEY_REQUIRED } from "./schemas/common";

export const downloadLinksNotes = {
    "GET /storage/:id/download-url": {
        tag: "Storage Explorer",
        id: "getDownloadUrlStatus",
        title: "Get Download Link Status",
        text: "Tells the creator of a download link whether it is still open, was fetched or has run out. A link of someone else answers `expired`.",
        query: {
            token: "The `data.token` of the link",
        },
        answers: {
            200: { text: "State of the link", schema: found(object({
                state: z.enum(["open", "fetched", "expired"]),
                expiresAt: z.int().optional().describe("Unix time in milliseconds"),
                fetchedAt: z.int().optional().describe("Unix time in milliseconds, once fetched"),
                fetchedFrom: z.string().optional().describe("Address that fetched it"),
            })) },
            400: "The token is missing",
        },
    },

    "POST /storage/:id/download-url": {
        tag: "Storage Explorer",
        id: "generateDownloadUrl",
        title: "Generate Download URL",
        text: `
            Creates a temporary, single-use download link that works without authentication.
            The token expires after 5 minutes and is consumed on first use.

            A decrypted link to a seekable archive downloads one database dump rather than the archive. Name it with \`database\`, which may be omitted when the backup holds exactly one database and no files. The response names the file after the backup and the database, so use \`wget --content-disposition\` or \`curl -OJ\` to keep that name.

            A link works only while its maker, and the API key it was made with, may still download in its tenant. A configuration backup gets no link and answers \`403\`, also for a platform admin.
        `,
        body: {
            file: { description: "Backup file path", example: "backups/mydb_2025-01-15.sql.gz.enc" },
            database: { description: "For a decrypted download of a seekable archive, the database dump to download", example: "shop_production" },
            databases: "Several database dumps of a seekable archive, by name, streamed as a `.tar.gz`. One without `selections` is sent on its own.",
            selections: "Files of a seekable archive, per directory source. An entry without paths means that whole source.",
            "selections[].src": "Directory source id from the archive index",
            profileIdOverride: "Vault profile to open the backup with, when the one it names does not fit",
        },
        answers: {
            200: { text: "Download URL generated", schema: object({
                success: z.boolean(),
                url: z.string().meta({ example: "https://your-instance.com/api/storage/public-download?token=..." }),
                expiresIn: z.string().meta({ example: "5 minutes" }),
                singleUse: z.boolean(),
                data: object({ fileName: z.string().optional(), url: z.string(), token: z.string(), expiresAt: z.int() }),
            }) },
            404: true,
            422: KEY_REQUIRED,
        },
    },

    "GET /storage/public-download": {
        tag: "Storage Explorer",
        id: "publicDownload",
        title: "Public Download",
        text: "Download a backup using a single-use token. No authentication required. Token is consumed on use. It answers `403` once the maker of the link, or the API key it was made with, may no longer download in its tenant, and for a configuration backup.",
        query: {
            token: "Single-use download token from `/download-url`",
        },
        answers: {
            200: { text: "Binary file stream", file: "application/octet-stream" },
            401: "Token invalid or expired",
            403: "The maker of the link may no longer download there, or the file is a configuration backup",
            422: KEY_REQUIRED,
        },
    },
} satisfies RouteNotes;
