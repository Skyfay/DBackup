import { StorageAdapter, StorageSession, FileInfo, DirectoryBrowseEntry, StorageReadOptions } from "@/lib/core/interfaces";
import { OneDriveSchema } from "@/lib/adapters/definitions";
import { Client } from "@microsoft/microsoft-graph-client";
import fs from "fs/promises";
import { createReadStream, createWriteStream } from "fs";
import path from "path";
import { createHash } from "crypto";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { LogLevel, LogType } from "@/lib/core/logs";
import { processState } from "@/lib/core/process-state";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { stripSlashes } from "@/lib/paths";
import { STATELESS_READ_CONCURRENCY } from "@/lib/adapters/storage/common/read-concurrency";
import { assertReadSize, collectCapped, isFileTooLarge, readLimitOf, textOf } from "@/lib/adapters/storage/common/read-limit";
import { createListingGuard, createPageGuard, descendableName, type ListingGuard } from "@/lib/adapters/storage/common/listing-limits";

const log = logger.child({ adapter: "onedrive" });

interface OneDriveConfig {
    clientId: string;
    clientSecret: string;
    refreshToken?: string;
    folderPath?: string;
}

// Microsoft OAuth token endpoint
const TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";

// OneDrive upload session threshold: files > 4 MB should use upload session
const SIMPLE_UPLOAD_LIMIT = 4 * 1024 * 1024; // 4 MB
const UPLOAD_CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB chunks for upload session (must be multiple of 320 KiB)

/**
 * Refreshes the access token using the stored refresh token.
 * Microsoft OAuth requires periodic token refresh (access tokens expire after ~1h).
 */
async function getAccessToken(config: OneDriveConfig): Promise<string> {
    if (!config.refreshToken) {
        throw new Error("OneDrive is not authorized. Please click 'Authorize with Microsoft' to connect your account.");
    }

    const body = new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
        grant_type: "refresh_token",
        scope: "Files.ReadWrite.All offline_access",
    });

    const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
    });

    if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Failed to refresh OneDrive access token: ${res.status} - ${errorText}`);
    }

    const data = await res.json();
    return data.access_token;
}

/**
 * Creates an authenticated Microsoft Graph client using OAuth2 refresh token.
 * The client automatically uses the access token for all API calls.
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

function createGraphClient(accessToken: string, config: OneDriveConfig): Client {
    const client = Client.init({
        authProvider: (done) => {
            done(null, accessToken);
        },
    });
    clientAccounts.set(client, accountKey(config));
    return client;
}

/**
 * Builds the OneDrive API path for a given file path relative to the user's drive root.
 * Uses the /me/drive/root:/path:/... format for path-based API access.
 */
function buildDrivePath(basePath: string | undefined, relativePath: string): string {
    const base = stripSlashes(basePath ?? "");
    const rel = relativePath.replace(/^\/+/, "");
    const fullPath = base ? `${base}/${rel}` : rel;
    return fullPath;
}

/**
 * Gets the drive item path for API calls.
 * Returns "/me/drive/root:/{path}:" for path-based access.
 */
function driveItemPath(filePath: string): string {
    return `/me/drive/root:/${encodeDrivePath(filePath)}:`;
}

/**
 * A path as Graph reads it inside a URL, each name encoded on its own. The client sends the path
 * as it is, so a name holding `%2e%2e`, `#` or `?` would otherwise be read as a parent folder, a
 * fragment or a query instead of a name.
 */
function encodeDrivePath(filePath: string): string {
    return filePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

/**
 * Ensures all parent folders exist for a given path.
 * Checks each segment via GET first; only creates if it doesn't exist.
 */
/**
 * In-flight folder creations, keyed by the full path being ensured.
 *
 * Looking a folder up and creating it when absent spans an await, so restoring several files
 * into the same folder at once would have every one of them find nothing and create its own.
 * Graph renames rather than merges on a name clash, so that surfaces as "Images 1", "Images 2"
 * beside the real one. Sharing the promise makes the others wait for the first.
 */
const folderCreations = processState("oneDrive.folderCreations", () => new Map<string, Promise<void>>());

async function ensureFolderExists(client: Client, folderPath: string): Promise<void> {
    const segments = folderPath.split("/").filter(Boolean);
    let currentPath = "";

    for (const segment of segments) {
        const targetPath = currentPath ? `${currentPath}/${segment}` : segment;
        const parentPath = currentPath;

        const inFlight = folderCreations.get(`${clientAccounts.get(client) ?? ""}:${targetPath}`);
        if (inFlight) {
            await inFlight;
            currentPath = targetPath;
            continue;
        }

        const creation = (async () => {
            // Check if the folder already exists
            try {
                await client
                    .api(driveItemPath(targetPath))
                    .select("id,folder")
                    .get();
                return; // Folder exists - continue to next segment
            } catch {
                // Folder doesn't exist - create it
            }

            const parentApiPath = parentPath
                ? `${driveItemPath(parentPath)}/children`
                : "/me/drive/root/children";

            try {
                await client.api(parentApiPath).post({
                    name: segment,
                    folder: {},
                    // Without this Graph silently renames a clash to "segment 1" instead of
                    // failing, which is how a duplicate would slip in despite the check above.
                    "@microsoft.graph.conflictBehavior": "fail",
                });
            } catch (e: unknown) {
                // Someone else created it first - which is the outcome we wanted anyway.
                const status = (e as { statusCode?: number })?.statusCode;
                if (status !== 409) throw e;
            }
        })();

        folderCreations.set(`${clientAccounts.get(client) ?? ""}:${targetPath}`, creation);
        try {
            await creation;
        } finally {
            folderCreations.delete(`${clientAccounts.get(client) ?? ""}:${targetPath}`);
        }

        currentPath = targetPath;
    }
}

/**
 * Whether a Graph call failed because the item it named does not exist: HTTP 404 with the
 * error code `itemNotFound`, as Graph answers a path that resolves to nothing.
 */
function isGraphItemNotFound(error: unknown): boolean {
    const e = error as { statusCode?: number; code?: string | null } | null;
    return e?.statusCode === 404 && e.code === "itemNotFound";
}

/** One page of the children of a folder, with the fields the listing selects. */
interface DriveChildrenPage {
    value?: Array<{ name: string; size?: number; lastModifiedDateTime?: string; folder?: unknown }>;
    "@odata.nextLink"?: string;
}

/**
 * Lists all files recursively under a OneDrive folder.
 * Returns a flat list with relative paths. With `missingAsEmpty`, a folder that does not exist
 * lists as empty instead of failing. Only the first page decides that, so a folder removed
 * halfway through a listing still fails it rather than dropping what was read.
 */
async function listFilesRecursive(
    client: Client,
    folderPath: string,
    prefix: string,
    missingAsEmpty = false,
    // Shared by every folder of one walk, so the whole tree counts against the limits of a
    // listing as it arrives, see `listing-limits.ts`.
    guard: ListingGuard = createListingGuard()
): Promise<FileInfo[]> {
    const files: FileInfo[] = [];
    const pages = createPageGuard();

    const apiPath = folderPath
        ? `${driveItemPath(folderPath)}/children`
        : "/me/drive/root/children";

    let url: string | null = apiPath;

    while (url) {
        let res: DriveChildrenPage;
        try {
            res = await client.api(url)
                .select("id,name,size,lastModifiedDateTime,folder,file")
                .top(200)
                .get();
        } catch (error: unknown) {
            if (missingAsEmpty && url === apiPath && isGraphItemNotFound(error)) return files;
            throw error;
        }

        for (const item of res.value || []) {
            const relativePath = prefix ? `${prefix}/${item.name}` : item.name;
            guard.add(relativePath);

            if (item.folder) {
                // A name of dots alone or with a slash would read this folder or one above it again.
                if (!descendableName(item.name)) continue;
                // Recurse into subfolder
                const subFolderPath = folderPath
                    ? `${folderPath}/${item.name}`
                    : item.name;
                const subFiles = await listFilesRecursive(client, subFolderPath, relativePath, false, guard);
                files.push(...subFiles);
            } else {
                files.push({
                    name: item.name,
                    path: relativePath,
                    size: item.size || 0,
                    lastModified: new Date(item.lastModifiedDateTime || Date.now()),
                });
            }
        }

        // Handle pagination
        url = res["@odata.nextLink"] || null;
        pages.next(url, res.value?.length ?? 0);
    }

    return files;
}

/**
 * Performs a single upload on an already-authenticated Graph client. The
 * folder cache prevents redundant ensureFolderExists calls when reused across
 * multiple uploads in the same session.
 */
async function performOneDriveUpload(
    client: Client,
    config: OneDriveConfig,
    localPath: string,
    remotePath: string,
    onProgress: ((percent: number) => void) | undefined,
    onLog: ((msg: string, level?: LogLevel, type?: LogType, details?: string) => void) | undefined,
    folderCache: Set<string>
): Promise<boolean> {
    try {
        const drivePath = buildDrivePath(config.folderPath, remotePath);
        const fileName = path.basename(drivePath);
        const dirPath = path.posix.dirname(drivePath);

        if (onLog) onLog(`Starting OneDrive upload: ${drivePath}`, "info", "storage");

        if (dirPath && dirPath !== "." && !folderCache.has(dirPath)) {
            await ensureFolderExists(client, dirPath);
            folderCache.add(dirPath);
        }

        // Delete existing file before upload to avoid "nameAlreadyExists" conflicts.
        try {
            await client.api(driveItemPath(drivePath)).delete();
        } catch {
            // File doesn't exist yet - that's fine
        }

        const stats = await fs.stat(localPath);
        const fileSize = stats.size;

        if (fileSize <= SIMPLE_UPLOAD_LIMIT) {
            const contents = await fs.readFile(localPath);
            await client
                .api(`${driveItemPath(drivePath)}/content`)
                .put(contents);
        } else {
            const session = await client
                .api(`${driveItemPath(drivePath)}/createUploadSession`)
                .post({
                    item: {
                        "@microsoft.graph.conflictBehavior": "replace",
                        name: fileName,
                    },
                });

            const uploadUrl = session.uploadUrl;
            const fileStream = createReadStream(localPath, { highWaterMark: UPLOAD_CHUNK_SIZE });
            let offset = 0;

            try {
                for await (const chunk of fileStream) {
                    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                    const end = offset + buffer.length - 1;

                    await fetch(uploadUrl, {
                        method: "PUT",
                        headers: {
                            "Content-Range": `bytes ${offset}-${end}/${fileSize}`,
                            "Content-Length": String(buffer.length),
                        },
                        body: buffer,
                    });

                    offset += buffer.length;

                    if (onProgress) {
                        onProgress(Math.min(99, Math.round((offset / fileSize) * 100)));
                    }
                }
            } finally {
                fileStream.destroy();
            }
        }

        if (onProgress) onProgress(100);
        if (onLog) onLog(`OneDrive upload completed: ${drivePath} (${fileSize} bytes)`, "info", "storage");
        return true;
    } catch (error: unknown) {
        log.error("OneDrive upload failed", { remotePath }, wrapError(error));
        if (onLog) onLog(`OneDrive upload failed: ${error instanceof Error ? error.message : String(error)}`, "error", "storage");
        return false;
    }
}

/**
 * The bytes of a file, at most the limit of the read, see `read-limit.ts`. The size of the item is
 * checked first and the download is cut at the limit, whatever the size said. Null when the file
 * is not there.
 */
async function readCappedBytes(config: OneDriveConfig, remotePath: string, options?: StorageReadOptions): Promise<Buffer | null> {
    const limit = readLimitOf(options);
    try {
        const accessToken = await getAccessToken(config);
        const client = createGraphClient(accessToken, config);
        const drivePath = buildDrivePath(config.folderPath, remotePath);

        // Get the download URL.
        // Do NOT use .select() - @microsoft.graph.downloadUrl is a computed
        // property that is only returned when the full item is requested.
        const item = await client
            .api(driveItemPath(drivePath))
            .get();

        const downloadUrl = item["@microsoft.graph.downloadUrl"];
        if (!downloadUrl) return null;
        assertReadSize(typeof item.size === "number" ? item.size : undefined, limit);

        const res = await fetch(downloadUrl);
        if (!res.ok || !res.body) {
            await res.body?.cancel().catch(() => undefined);
            return null;
        }
        return await collectCapped(Readable.fromWeb(res.body as never), limit);
    } catch (error) {
        if (isFileTooLarge(error)) throw error;
        return null;
    }
}

export const OneDriveAdapter: StorageAdapter = {
    id: "onedrive",
    type: "storage",
    name: "Microsoft OneDrive",
    configSchema: OneDriveSchema,
    // clientSecret + refreshToken live in an OAUTH credential profile; clientId
    // stays structural. The refreshToken is written by the OAuth callback.
    credentials: { primary: "OAUTH" },

    async openSession(config: OneDriveConfig, onLog?): Promise<StorageSession> {
        const accessToken = await getAccessToken(config);
        const client = createGraphClient(accessToken, config);
        if (onLog) onLog("Authenticated with Microsoft Graph", "info", "storage");
        const folderCache = new Set<string>();
        return {
            upload: (localPath, remotePath, onProgress, uploadLog) =>
                performOneDriveUpload(client, config, localPath, remotePath, onProgress, uploadLog ?? onLog, folderCache),
            close: async () => { },
        };
    },

    async upload(
        config: OneDriveConfig,
        localPath: string,
        remotePath: string,
        onProgress?: (percent: number) => void,
        onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void
    ): Promise<boolean> {
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);
            return await performOneDriveUpload(client, config, localPath, remotePath, onProgress, onLog, new Set());
        } catch (error: unknown) {
            log.error("OneDrive upload failed", { remotePath }, wrapError(error));
            if (onLog) onLog(`OneDrive upload failed: ${error instanceof Error ? error.message : String(error)}`, "error", "storage");
            return false;
        }
    },

    async downloadRange(
        config: OneDriveConfig,
        remotePath: string,
        start: number,
        end: number
    ): Promise<NodeJS.ReadableStream> {
        // An empty range is legal - a zero-length file's archive entry produces one.
        if (end < start) return Readable.from([]);

        const client = createGraphClient(await getAccessToken(config), config);
        const item = await client.api(driveItemPath(buildDrivePath(config.folderPath, remotePath))).get();

        const downloadUrl = item["@microsoft.graph.downloadUrl"];
        if (!downloadUrl) throw new Error("Could not get download URL for file");

        const res = await fetch(downloadUrl, { headers: { Range: `bytes=${start}-${end}` } });
        if (!res.ok || !res.body) throw new Error(`Ranged download failed with status ${res.status}`);
        return Readable.fromWeb(res.body as never);
    },

    async download(
        config: OneDriveConfig,
        remotePath: string,
        localPath: string,
        onProgress?: (processed: number, total: number) => void,
        onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void
    ): Promise<boolean> {
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);
            const drivePath = buildDrivePath(config.folderPath, remotePath);

            if (onLog) onLog(`Starting OneDrive download: ${drivePath}`, "info", "storage");

            // Ensure local directory exists
            await fs.mkdir(path.dirname(localPath), { recursive: true });

            // Get the download URL from the drive item.
            // Do NOT use .select() - @microsoft.graph.downloadUrl is a computed
            // property that is only returned when the full item is requested.
            const item = await client
                .api(driveItemPath(drivePath))
                .get();

            const downloadUrl = item["@microsoft.graph.downloadUrl"];
            if (!downloadUrl) {
                throw new Error("Could not get download URL for file");
            }

            // Download using streaming fetch
            const res = await fetch(downloadUrl);
            if (!res.ok || !res.body) {
                throw new Error(`Download failed with status ${res.status}`);
            }

            const total = Number(item.size) || 0;
            const source = Readable.fromWeb(res.body as any);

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

            if (onLog) onLog(`OneDrive download completed: ${drivePath}`, "info", "storage");
            return true;
        } catch (error: unknown) {
            log.error("OneDrive download failed", { remotePath }, wrapError(error));
            if (onLog) onLog(`OneDrive download failed: ${error instanceof Error ? error.message : String(error)}`, "error", "storage");
            return false;
        }
    },

    readConcurrency: STATELESS_READ_CONCURRENCY,

    async read(config: OneDriveConfig, remotePath: string, options?: StorageReadOptions): Promise<string | null> {
        return textOf(await readCappedBytes(config, remotePath, options));
    },

    readBytes: readCappedBytes,

    async list(config: OneDriveConfig, dir: string = ""): Promise<FileInfo[]> {
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);
            const basePath = stripSlashes(config.folderPath ?? "");
            const isSubfolder = Boolean(dir && dir !== ".");
            const listPath = isSubfolder
                ? (basePath ? `${basePath}/${dir}` : dir)
                : basePath;

            // A subfolder nothing was written to yet is not there. It lists as empty, like on the
            // other destinations. A missing root still fails.
            return await listFilesRecursive(client, listPath, dir || "", isSubfolder);
        } catch (error: unknown) {
            log.error("OneDrive list failed", { dir }, wrapError(error));
            throw error;
        }
    },

    async browseDirectories(config: OneDriveConfig, subPath: string = ""): Promise<DirectoryBrowseEntry[]> {
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);
            const basePath = stripSlashes(config.folderPath ?? "");
            const listPath = subPath ? (basePath ? `${basePath}/${subPath}` : subPath) : basePath;

            const apiPath = listPath
                ? `${driveItemPath(listPath)}/children`
                : "/me/drive/root/children";

            const entries: DirectoryBrowseEntry[] = [];
            let url: string | null = apiPath;

            while (url) {
                const res = await client.api(url)
                    .select("id,name,folder")
                    .filter("folder ne null")
                    .top(200)
                    .orderby("name")
                    .get();

                for (const item of res.value || []) {
                    if (item.folder) {
                        entries.push({ name: item.name, path: subPath ? `${subPath}/${item.name}` : item.name });
                    }
                }

                url = res["@odata.nextLink"] || null;
            }

            return entries;
        } catch (error: unknown) {
            log.error("OneDrive browseDirectories failed", { subPath }, wrapError(error));
            throw error;
        }
    },

    async delete(config: OneDriveConfig, remotePath: string): Promise<boolean> {
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);
            const drivePath = buildDrivePath(config.folderPath, remotePath);

            await client.api(driveItemPath(drivePath)).delete();
            return true;
        } catch (error: unknown) {
            // If file doesn't exist, treat as success
            const errStr = String(error);
            if (errStr.includes("itemNotFound") || errStr.includes("404")) {
                return true;
            }
            log.error("OneDrive delete failed", { remotePath }, wrapError(error));
            return false;
        }
    },

    async verifyChecksum(config: OneDriveConfig, remotePath: string, checksums: { sha256?: string; md5?: string }): Promise<'passed' | 'failed' | 'unsupported'> {
        if (!checksums.sha256) return 'unsupported';
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);
            const drivePath = buildDrivePath(config.folderPath, remotePath);
            const item = await client.api(driveItemPath(drivePath)).select('id,file').get();
            const sha256Base64: string | undefined = item?.file?.hashes?.sha256Hash;
            if (!sha256Base64) return 'unsupported';
            const sha256Hex = Buffer.from(sha256Base64, 'base64').toString('hex').toLowerCase();
            return sha256Hex === checksums.sha256.toLowerCase() ? 'passed' : 'failed';
        } catch {
            return 'unsupported';
        }
    },

    async ping(config: OneDriveConfig): Promise<{ success: boolean; message: string }> {
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);
            await client.api("/me/drive").select("id").get();
            return { success: true, message: "Connection successful" };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.includes("invalid_grant") || message.includes("AADSTS")) {
                return { success: false, message: "Authorization expired. Please re-authorize with Microsoft." };
            }
            return { success: false, message: `OneDrive connection failed: ${message}` };
        }
    },

    async test(config: OneDriveConfig): Promise<{ success: boolean; message: string }> {
        try {
            const accessToken = await getAccessToken(config);
            const client = createGraphClient(accessToken, config);

            // Test 1: Verify we can access the drive
            const drive = await client.api("/me/drive").select("id,owner").get();
            const ownerName = drive.owner?.user?.displayName || "Unknown";

            // Test 2: Verify folder path exists (or root)
            const basePath = stripSlashes(config.folderPath ?? "");
            if (basePath) {
                try {
                    const folder = await client
                        .api(driveItemPath(basePath))
                        .select("id,folder")
                        .get();
                    if (!folder.folder) {
                        return { success: false, message: `The specified path "${basePath}" is not a folder.` };
                    }
                } catch {
                    // Try to create the folder
                    try {
                        await ensureFolderExists(client, basePath);
                    } catch (_createErr: unknown) {
                        return { success: false, message: `Folder "${basePath}" does not exist and could not be created.` };
                    }
                }
            }

            // Test 3: Write and delete a test file inside the dedicated subfolder
            const ts = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
            const testFileName = `connection-test-onedrive-${ts}.txt`;
            const testSubdir = basePath ? `${basePath}/.dbackup/test` : `.dbackup/test`;
            const testPath = `${testSubdir}/${testFileName}`;
            await ensureFolderExists(client, testSubdir);
            let testFileUploaded = false;

            try {
                await client
                    .api(`${driveItemPath(testPath)}/content`)
                    .put(Buffer.from("Connection Test"));
                testFileUploaded = true;

                await client.api(driveItemPath(testPath)).delete();
                testFileUploaded = false;
            } finally {
                if (testFileUploaded) await client.api(driveItemPath(testPath)).delete().catch(() => {});
            }

            return {
                success: true,
                message: `Connection successful - Owner: ${ownerName} (Write/Delete verified)`,
            };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);

            if (message.includes("invalid_grant") || message.includes("AADSTS")) {
                return { success: false, message: "Authorization expired. Please re-authorize with Microsoft." };
            }
            if (message.includes("not authorized") || message.includes("Authorize")) {
                return { success: false, message };
            }

            return { success: false, message: `OneDrive connection failed: ${message}` };
        }
    },
};
