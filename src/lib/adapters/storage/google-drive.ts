import { StorageAdapter, FileInfo, DirectoryBrowseEntry, StorageReadOptions } from "@/lib/core/interfaces";
import { GoogleDriveSchema } from "@/lib/adapters/definitions";
import { auth, drive as driveClient, drive_v3 } from "@googleapis/drive";
import { Readable, Transform } from "stream";
import fs from "fs/promises";
import { createReadStream, createWriteStream } from "fs";
import path from "path";
import { createHash } from "crypto";
import { pipeline } from "stream/promises";
import { LogLevel, LogType } from "@/lib/core/logs";
import { processState } from "@/lib/core/process-state";
import { logger } from "@/lib/logging/logger";
import { ValidationError, wrapError } from "@/lib/logging/errors";
import { STATELESS_READ_CONCURRENCY } from "@/lib/adapters/storage/common/read-concurrency";
import { assertReadSize, collectCapped, isFileTooLarge, readLimitOf, textOf } from "@/lib/adapters/storage/common/read-limit";
import { createListingGuard, createPageGuard, type ListingGuard } from "@/lib/adapters/storage/common/listing-limits";

const log = logger.child({ adapter: "google-drive" });

interface GoogleDriveConfig {
    clientId: string;
    clientSecret: string;
    refreshToken?: string;
    folderId?: string;
}

/** What Google makes the ID of a file or folder of, `root` included. */
const DRIVE_ID = /^[A-Za-z0-9_-]+$/;

/**
 * Whether a folder ID from a request can go into a Drive query. The query quotes it, so a quote
 * in a crafted ID could widen a list of folders to every file of the drive.
 */
export function isDriveFolderId(value: string): boolean {
    return DRIVE_ID.test(value);
}

/**
 * Creates an authenticated Google Drive client using OAuth2 refresh token.
 * Throws if no refresh token is available (user must authorize first).
 */
/**
 * The account a client works for, from the app and the grant of its connection. The in-flight
 * folder lookups below are kept per account, so two connections of different tenants that write
 * into a folder of the same name at the same moment never share one.
 */
const clientAccounts = new WeakMap<object, string>();

function accountKey(config: { clientId?: string; refreshToken?: string }): string {
    return createHash("sha256").update(`${config.clientId ?? ""}\n${config.refreshToken ?? ""}`).digest("hex").slice(0, 16);
}

function createDriveClient(config: GoogleDriveConfig): drive_v3.Drive {
    if (!config.refreshToken) {
        throw new Error("Google Drive is not authorized. Please click 'Authorize with Google' to connect your account.");
    }

    const oauth2Client = new auth.OAuth2(
        config.clientId,
        config.clientSecret
    );

    oauth2Client.setCredentials({
        refresh_token: config.refreshToken,
    });

    const drive = driveClient({ version: "v3", auth: oauth2Client });
    clientAccounts.set(drive, accountKey(config));
    return drive;
}

/**
 * Resolves a path like "backups/mysql/daily" into a folder ID by creating
 * folders as needed. Returns the final folder ID.
 * If folderId is set, uses that as root. Otherwise uses Drive root.
 */
/**
 * In-flight folder resolutions, keyed by parent id and segment name.
 *
 * Drive identifies a folder by its id, not by its name, so two folders called "Images" under
 * the same parent are perfectly legal and the API creates both without complaint. Looking a
 * folder up and creating it when absent is therefore a read-modify-write across an await:
 * with several files being restored at once, every one of them sees "no such folder" and
 * makes its own, and the restored tree ends up scattered across duplicates.
 *
 * Sharing the promise makes the second caller wait for the first one's folder instead of
 * creating a rival. Entries are dropped once settled, so a folder deleted between restores is
 * looked up again rather than remembered wrongly.
 */
const folderResolutions = processState("googleDrive.folderResolutions", () => new Map<string, Promise<string>>());

/**
 * The id of the folder called `segment` under a parent, or null when there is none. Looks up
 * only and creates nothing.
 */
async function findFolder(
    drive: drive_v3.Drive,
    parentId: string,
    segment: string
): Promise<string | null> {
    // Escape \ before ' to prevent query injection
    const query = `name='${segment.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const res = await drive.files.list({
        q: query,
        fields: "files(id, name)",
        spaces: "drive",
    });

    // Several matches mean duplicates already exist, from an earlier run or made by hand.
    // Always taking the first keeps a restore landing in one place.
    const first = res.data.files?.[0];
    return first ? first.id! : null;
}

async function resolveSegment(
    drive: drive_v3.Drive,
    parentId: string,
    segment: string
): Promise<string> {
    const key = `${clientAccounts.get(drive) ?? ""}:${parentId}/${segment}`;
    const inFlight = folderResolutions.get(key);
    if (inFlight) return inFlight;

    const resolution = (async () => {
        const existing = await findFolder(drive, parentId, segment);
        if (existing) return existing;

        const folder = await drive.files.create({
            requestBody: {
                name: segment,
                mimeType: "application/vnd.google-apps.folder",
                parents: [parentId],
            },
            fields: "id",
        });
        return folder.data.id!;
    })();

    folderResolutions.set(key, resolution);
    try {
        return await resolution;
    } finally {
        folderResolutions.delete(key);
    }
}

async function resolveOrCreatePath(
    drive: drive_v3.Drive,
    baseFolderId: string | undefined,
    relativePath: string
): Promise<string> {
    const parentId = baseFolderId || "root";

    // Get directory part only (strip filename)
    const dirPath = path.posix.dirname(relativePath);
    if (dirPath === "." || dirPath === "/") return parentId;

    const segments = dirPath.split("/").filter(Boolean);
    let currentParent = parentId;

    for (const segment of segments) {
        currentParent = await resolveSegment(drive, currentParent, segment);
    }

    return currentParent;
}

/**
 * Resolves a folder path like "tenants/abc" below a base folder into the id of its last folder,
 * or null when any folder on the way is not there. Unlike `resolveOrCreatePath` it creates
 * nothing, so looking at a folder nobody wrote to leaves the drive as it was.
 */
async function findFolderPath(
    drive: drive_v3.Drive,
    baseFolderId: string,
    folderPath: string
): Promise<string | null> {
    let currentParent = baseFolderId;
    for (const segment of folderPath.split("/").filter(Boolean)) {
        const next = await findFolder(drive, currentParent, segment);
        if (!next) return null;
        currentParent = next;
    }
    return currentParent;
}

/**
 * Finds a file by name in a specific folder.
 */
async function findFile(
    drive: drive_v3.Drive,
    folderId: string,
    fileName: string
): Promise<drive_v3.Schema$File | null> {
    const query = `name='${fileName.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' and '${folderId}' in parents and trashed=false`;
    const res = await drive.files.list({
        q: query,
        fields: "files(id, name, size, modifiedTime, mimeType)",
        spaces: "drive",
    });

    return res.data.files?.[0] || null;
}

/** What one walk of a Drive shares between its folders: the count of its entries and the folders it read. */
interface DriveWalk {
    guard: ListingGuard;
    visited: Set<string>;
}

/**
 * Lists all files recursively under a folder.
 * Returns flat list with relative paths.
 *
 * Every entry, a folder too, passes the guard of the walk as it arrives, and a folder is read once
 * however often it is listed, since a Drive folder can have several parents and a folder may be
 * listed below itself. A listing of pages without end stops too, see `listing-limits.ts`.
 */
async function listFilesRecursive(
    drive: drive_v3.Drive,
    folderId: string,
    prefix: string = "",
    walk: DriveWalk = { guard: createListingGuard(), visited: new Set<string>() }
): Promise<FileInfo[]> {
    const files: FileInfo[] = [];
    if (walk.visited.has(folderId)) return files;
    walk.visited.add(folderId);
    const pages = createPageGuard();
    let pageToken: string | undefined;

    do {
        const res = await drive.files.list({
            q: `'${folderId}' in parents and trashed=false`,
            fields: "nextPageToken, files(id, name, size, modifiedTime, mimeType)",
            spaces: "drive",
            pageSize: 1000,
            pageToken,
        });

        for (const file of res.data.files || []) {
            const relativePath = prefix ? `${prefix}/${file.name}` : file.name!;
            walk.guard.add(relativePath);

            if (file.mimeType === "application/vnd.google-apps.folder") {
                // Recurse into subfolder
                const subFiles = await listFilesRecursive(drive, file.id!, relativePath, walk);
                files.push(...subFiles);
            } else {
                files.push({
                    name: file.name!,
                    path: relativePath,
                    size: parseInt(file.size || "0", 10),
                    lastModified: new Date(file.modifiedTime || Date.now()),
                });
            }
        }

        pageToken = res.data.nextPageToken || undefined;
        pages.next(pageToken, res.data.files?.length ?? 0);
    } while (pageToken);

    return files;
}

/**
 * The bytes of a file, at most the limit of the read, see `read-limit.ts`. The size Drive lists is
 * checked first and the stream is cut at the limit, whatever the size said. Null when the file is
 * not there.
 */
async function readCappedBytes(config: GoogleDriveConfig, remotePath: string, options?: StorageReadOptions): Promise<Buffer | null> {
    const limit = readLimitOf(options);
    try {
        const drive = createDriveClient(config);
        const fileName = path.basename(remotePath);
        const dirPath = path.posix.dirname(remotePath);

        // Resolve folder path
        const folderId = dirPath === "."
            ? (config.folderId || "root")
            : await resolveOrCreatePath(drive, config.folderId, dirPath + "/dummy");

        const file = await findFile(drive, folderId, fileName);
        if (!file) return null;
        assertReadSize(file.size === undefined || file.size === null ? undefined : Number(file.size), limit);

        const res = await drive.files.get(
            { fileId: file.id!, alt: "media" },
            { responseType: "stream" }
        );
        return await collectCapped(res.data as unknown as Readable, limit);
    } catch (error) {
        if (isFileTooLarge(error)) throw error;
        return null;
    }
}

export const GoogleDriveAdapter: StorageAdapter = {
    id: "google-drive",
    type: "storage",
    name: "Google Drive",
    configSchema: GoogleDriveSchema,
    // clientSecret + refreshToken live in an OAUTH credential profile; clientId
    // stays structural. The refreshToken is written by the OAuth callback.
    credentials: { primary: "OAUTH" },

    async upload(
        config: GoogleDriveConfig,
        localPath: string,
        remotePath: string,
        onProgress?: (percent: number) => void,
        onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void
    ): Promise<boolean> {
        try {
            const drive = createDriveClient(config);
            const fileName = path.basename(remotePath);

            if (onLog) onLog(`Starting Google Drive upload: ${remotePath}`, "info", "storage");

            // Resolve or create folder structure
            const folderId = await resolveOrCreatePath(drive, config.folderId, remotePath);

            // Check if file already exists (for overwrite)
            const existing = await findFile(drive, folderId, fileName);

            // Get file size for progress tracking
            const stats = await fs.stat(localPath);
            const fileSize = stats.size;

            // Track upload progress via stream
            const fileStream = createReadStream(localPath);
            let uploaded = 0;
            fileStream.on('data', (chunk) => {
                uploaded += chunk.length;
                if (onProgress && fileSize > 0) {
                    onProgress(Math.min(99, Math.round((uploaded / fileSize) * 100)));
                }
            });

            const media = {
                body: fileStream,
            };

            if (existing) {
                // Update existing file
                await drive.files.update({
                    fileId: existing.id!,
                    media,
                    fields: "id, name, size",
                });
            } else {
                // Create new file
                await drive.files.create({
                    requestBody: {
                        name: fileName,
                        parents: [folderId],
                    },
                    media,
                    fields: "id, name, size",
                });
            }

            if (onProgress) onProgress(100);
            if (onLog) onLog(`Google Drive upload completed: ${remotePath} (${fileSize} bytes)`, "info", "storage");
            return true;
        } catch (error: unknown) {
            log.error("Google Drive upload failed", { remotePath }, wrapError(error));
            if (onLog) onLog(`Google Drive upload failed: ${error instanceof Error ? error.message : String(error)}`, "error", "storage");
            return false;
        }
    },

    async downloadRange(
        config: GoogleDriveConfig,
        remotePath: string,
        start: number,
        end: number
    ): Promise<NodeJS.ReadableStream> {
        // An empty range is legal - a zero-length file's archive entry produces one.
        if (end < start) return Readable.from([]);

        const drive = createDriveClient(config);
        const dirPath = path.posix.dirname(remotePath);
        const targetFolderId = await resolveOrCreatePath(drive, config.folderId, dirPath === "." ? "dummy" : dirPath + "/dummy");

        const file = await findFile(drive, targetFolderId, path.basename(remotePath));
        if (!file) throw new Error(`File not found: ${remotePath}`);

        const res = await drive.files.get(
            { fileId: file.id!, alt: "media" },
            { responseType: "stream", headers: { Range: `bytes=${start}-${end}` } }
        );
        return res.data as unknown as Readable;
    },

    async download(
        config: GoogleDriveConfig,
        remotePath: string,
        localPath: string,
        onProgress?: (processed: number, total: number) => void,
        onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void
    ): Promise<boolean> {
        try {
            const drive = createDriveClient(config);
            const fileName = path.basename(remotePath);
            const dirPath = path.posix.dirname(remotePath);

            if (onLog) onLog(`Starting Google Drive download: ${remotePath}`, "info", "storage");

            // Actually resolve to the correct parent
            const targetFolderId = await resolveOrCreatePath(drive, config.folderId, dirPath === "." ? "dummy" : dirPath + "/dummy");

            const file = await findFile(drive, targetFolderId, fileName);
            if (!file) {
                if (onLog) onLog(`File not found: ${remotePath}`, "error", "storage");
                return false;
            }

            // Ensure local directory exists
            await fs.mkdir(path.dirname(localPath), { recursive: true });

            const res = await drive.files.get(
                { fileId: file.id!, alt: "media" },
                { responseType: "stream" }
            );

            const source = res.data as unknown as Readable;
            const total = Number(file.size) || 0;

            if (onProgress && total > 0) {
                let processed = 0;
                const tracker = new Transform({
                    transform(chunk, _encoding, callback) {
                        processed += chunk.length;
                        onProgress!(processed, total);
                        callback(null, chunk);
                    }
                });
                await pipeline(source, tracker, createWriteStream(localPath));
            } else {
                await pipeline(source, createWriteStream(localPath));
            }

            if (onLog) onLog(`Google Drive download completed: ${remotePath}`, "info", "storage");
            return true;
        } catch (error: unknown) {
            log.error("Google Drive download failed", { remotePath }, wrapError(error));
            if (onLog) onLog(`Google Drive download failed: ${error instanceof Error ? error.message : String(error)}`, "error", "storage");
            return false;
        }
    },

    readConcurrency: STATELESS_READ_CONCURRENCY,

    async read(config: GoogleDriveConfig, remotePath: string, options?: StorageReadOptions): Promise<string | null> {
        return textOf(await readCappedBytes(config, remotePath, options));
    },

    readBytes: readCappedBytes,

    async list(config: GoogleDriveConfig, dir: string = ""): Promise<FileInfo[]> {
        try {
            const drive = createDriveClient(config);
            let rootFolderId = config.folderId || "root";

            // Navigate to subdir if specified. Only looked up, never created: a subfolder nothing
            // was written to yet is not there and lists as empty, like on the other destinations.
            if (dir && dir !== ".") {
                const folderId = await findFolderPath(drive, rootFolderId, dir);
                if (!folderId) return [];
                rootFolderId = folderId;
            }

            return await listFilesRecursive(drive, rootFolderId, dir || "");
        } catch (error: unknown) {
            log.error("Google Drive list failed", { dir }, wrapError(error));
            throw error;
        }
    },

    /**
     * Lists immediate child folders. Unlike other adapters, Google Drive is ID-based, not
     * path-based - subPath (when non-empty) is itself a folder ID returned by a previous call,
     * not a path string. Empty subPath means "start at this adapter's configured root".
     */
    async browseDirectories(config: GoogleDriveConfig, subPath: string = ""): Promise<DirectoryBrowseEntry[]> {
        const parentId = subPath || config.folderId || "root";
        if (!isDriveFolderId(parentId)) {
            throw new ValidationError("Not a Google Drive folder ID.", { field: "path" });
        }
        try {
            const drive = createDriveClient(config);

            const query = `'${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
            const entries: DirectoryBrowseEntry[] = [];
            let pageToken: string | undefined;

            do {
                const res = await drive.files.list({
                    q: query,
                    fields: "nextPageToken, files(id, name)",
                    spaces: "drive",
                    orderBy: "name",
                    pageSize: 100,
                    pageToken,
                });
                for (const f of res.data.files || []) {
                    entries.push({ name: f.name || "Untitled", path: f.id! });
                }
                pageToken = res.data.nextPageToken || undefined;
            } while (pageToken);

            return entries;
        } catch (error: unknown) {
            log.error("Google Drive browseDirectories failed", { subPath }, wrapError(error));
            throw error;
        }
    },

    async delete(config: GoogleDriveConfig, remotePath: string): Promise<boolean> {
        try {
            const drive = createDriveClient(config);
            const fileName = path.basename(remotePath);
            const dirPath = path.posix.dirname(remotePath);

            const folderId = dirPath === "."
                ? (config.folderId || "root")
                : await resolveOrCreatePath(drive, config.folderId, dirPath + "/dummy");

            const file = await findFile(drive, folderId, fileName);
            if (!file) return true; // File already gone

            await drive.files.delete({ fileId: file.id! });
            return true;
        } catch (error: unknown) {
            log.error("Google Drive delete failed", { remotePath }, wrapError(error));
            return false;
        }
    },

    async verifyChecksum(config: GoogleDriveConfig, remotePath: string, checksums: { sha256?: string; md5?: string }): Promise<'passed' | 'failed' | 'unsupported'> {
        if (!checksums.md5) return 'unsupported';
        try {
            const drive = createDriveClient(config);
            const fileName = path.basename(remotePath);
            const dirPath = path.posix.dirname(remotePath);
            const folderId = dirPath === '.'
                ? (config.folderId || 'root')
                : await resolveOrCreatePath(drive, config.folderId, dirPath + '/dummy');
            const file = await findFile(drive, folderId, fileName);
            if (!file?.id) return 'unsupported';
            const details = await drive.files.get({ fileId: file.id, fields: 'md5Checksum' });
            const md5 = details.data.md5Checksum;
            if (!md5) return 'unsupported';
            return md5.toLowerCase() === checksums.md5.toLowerCase() ? 'passed' : 'failed';
        } catch {
            return 'unsupported';
        }
    },

    async ping(config: GoogleDriveConfig): Promise<{ success: boolean; message: string }> {
        try {
            const drive = createDriveClient(config);
            const folderId = config.folderId || "root";
            await drive.files.get({ fileId: folderId, fields: "id" });
            return { success: true, message: "Connection successful" };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.includes("invalid_grant") || message.includes("Token has been expired")) {
                return { success: false, message: "Authorization expired. Please re-authorize with Google." };
            }
            return { success: false, message: `Google Drive connection failed: ${message}` };
        }
    },

    async test(config: GoogleDriveConfig): Promise<{ success: boolean; message: string }> {
        try {
            const drive = createDriveClient(config);
            const folderId = config.folderId || "root";

            // Test 1: Verify we can access the folder
            if (config.folderId) {
                const folder = await drive.files.get({
                    fileId: config.folderId,
                    fields: "id, name, mimeType",
                });
                if (folder.data.mimeType !== "application/vnd.google-apps.folder") {
                    return { success: false, message: "The specified Folder ID is not a folder." };
                }
            }

            // Test 2: Write a test file inside the dedicated subfolder
            const ts = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
            const testFileName = `connection-test-google-drive-${ts}`;
            const testSubfolderId = await resolveOrCreatePath(drive, folderId, `.dbackup/test/${testFileName}`);
            const testFile = await drive.files.create({
                requestBody: {
                    name: testFileName,
                    parents: [testSubfolderId],
                },
                media: {
                    mimeType: "text/plain",
                    body: Readable.from(["Connection Test"]),
                },
                fields: "id",
            });
            let testFileId: string | undefined = testFile.data.id ?? undefined;

            // Test 3: Delete the test file
            try {
                await drive.files.delete({ fileId: testFileId! });
                testFileId = undefined;
            } finally {
                if (testFileId) await drive.files.delete({ fileId: testFileId }).catch(() => {});
            }

            return { success: true, message: "Connection successful (Write/Delete verified)" };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);

            if (message.includes("invalid_grant") || message.includes("Token has been expired")) {
                return { success: false, message: "Authorization expired. Please re-authorize with Google." };
            }
            if (message.includes("not authorized") || message.includes("Authorize")) {
                return { success: false, message: message };
            }

            return { success: false, message: `Google Drive connection failed: ${message}` };
        }
    },
};
