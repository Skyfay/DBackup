import { mkdtempSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { generateFileDownloadToken, generateLinkToken, generateSelectionDownloadToken, generateSharedDownloadToken } from "@/lib/auth/download-tokens";
import { BACKUP } from "../extras";
import type { Who } from "./types";

/** A file a download parked for the caller, gone with the temporary folder of the harness. */
function parked(): string {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "parked-")), "dump.sql");
    writeFileSync(file, "-- dump");
    return file;
}

const SERVED = { fileName: "dump.sql", contentType: "application/octet-stream" };

// Each works once and for the caller alone, like the ones the app makes, so every call gets its own.

/** A link to the backup of Acme, as the download dialog makes one. */
export const linkToken = (who: Who) => generateLinkToken({ ...who, storageId: "acme-nas", file: BACKUP, decrypt: false }).token;
/** A selection out of the backup of Acme, as Restore files prepares one. */
export const selectionToken = (who: Who) => generateSelectionDownloadToken({ ...who, storageId: "acme-nas", file: BACKUP, fileName: SERVED.fileName });
/** The dump of a database on a shared server. */
export const sharedToken = (who: Who) => generateSharedDownloadToken({ ...who, ...SERVED, storageId: "globex-nas", file: BACKUP, tempFile: parked() });
/** The copy of the database of DBackup, under the name its route gives such a token. */
export const databaseToken = (who: Who) => generateFileDownloadToken({ ...who, ...SERVED, storageId: "dbackup-database", file: "dump.sql", tempFile: parked() });
