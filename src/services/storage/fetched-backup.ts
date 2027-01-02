import { randomUUID } from "crypto";
import fsPromises from "fs/promises";
import path from "path";

import { ServiceError } from "@/lib/logging/errors";
import { privateTempPath } from "@/lib/private-temp-dir";
import { storageService } from "@/services/storage/storage-service";

/** A backup that lies in a temp file, ready to be sent. Whoever takes it removes the file. */
export interface FetchedBackup {
    tempFile: string;
    fileName: string;
    contentType: string;
}

type DownloadOptions = Parameters<typeof storageService.downloadFile>[4];

/** What the file is called once it is decrypted or packed, where the service did not name it. */
function fileNameOf(file: string, isZip: boolean, decrypt: boolean): string {
    const name = path.basename(file);
    if (isZip) return `${name.replace(/\.enc$/, "")}.zip`;
    return decrypt && name.endsWith(".enc") ? name.slice(0, -4) : name;
}

/**
 * Fetches a backup into a temp file, decrypted when asked. When it fails the temp file is gone.
 *
 * The file has a name nobody can guess in the private folder, so two downloads never meet, no one
 * lays a file there first and nobody else reads the backup, decrypted or not.
 */
export async function fetchBackup(storageId: string, file: string, decrypt: boolean, options?: DownloadOptions): Promise<FetchedBackup> {
    const tempFile = await privateTempPath(`download_${randomUUID()}`);
    try {
        const result = await storageService.downloadFile(storageId, file, tempFile, decrypt, options);
        if (!result.success) throw new ServiceError("FetchedBackup", "download", "The storage did not hand out the backup");
        return {
            tempFile,
            // The service names a dump it pulled out of a seekable archive itself.
            fileName: result.fileName ?? fileNameOf(file, result.isZip ?? false, decrypt),
            contentType: result.isZip ? "application/zip" : "application/octet-stream",
        };
    } catch (error: unknown) {
        await dropFetched(tempFile);
        throw error;
    }
}

/** Removes the temp file of a backup that was never sent. */
export async function dropFetched(tempFile: string): Promise<void> {
    await fsPromises.unlink(tempFile).catch(() => {});
}
