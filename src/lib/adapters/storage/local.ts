import { StorageAdapter, ConnectivityContext, FileInfo, DirectoryBrowseEntry, ListTreeOptions, ListTreeResult, PrunedDirectory, StorageReadOptions, UploadOptions } from "@/lib/core/interfaces";
import { canPruneDirectory } from "@/lib/exclude-patterns";
import { calculateFileChecksum } from "@/lib/crypto/checksum";
import { LogLevel, LogType } from "@/lib/core/logs";
import { LocalStorageSchema } from "@/lib/adapters/definitions";
import { STORAGE_ROLES } from "@/lib/core/storage-roles";
import fs from "fs/promises";
import path from "path";
import { createReadStream, createWriteStream } from "fs";
import { Readable } from "stream";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
import { pipeline } from "stream/promises";
import { logger } from "@/lib/logging/logger";
import { wrapError, AdapterError } from "@/lib/logging/errors";
import { STATELESS_READ_CONCURRENCY } from "@/lib/adapters/storage/common/read-concurrency";
import { assertReadSize, collectCapped, isFileTooLarge, readLimitOf, textOf } from "@/lib/adapters/storage/common/read-limit";
import { TooManyLinksError, inside, pathParts, realExisting as realPathOf, walkParts } from "@/lib/server/real-path";
import { restoreFolderOf } from "@/lib/adapters/storage/common/restore-folder";

const log = logger.child({ adapter: "local-filesystem" });

/**
 * Resolves a remote path against the adapter's configured root, refusing anything that
 * escapes it.
 *
 * Every remote path in DBackup is relative to the adapter's own root, so a leading slash
 * means "the root of this adapter", never the root of the host filesystem. It has to be
 * stripped before resolving: `path.resolve(base, "/restore")` yields `/restore`, because an
 * absolute second argument discards the base entirely - which would reject perfectly
 * ordinary target paths like `/restore` that the UI itself suggests. Every other adapter
 * already behaves this way by using `path.posix.join()`.
 *
 * Stripping is safe: the containment check below still runs on the resolved result, so
 * `/../etc/passwd` and `/restore/../../etc/passwd` are both still rejected.
 */
function resolveLexicalPath(basePath: string, relativePath: string): string {
    const resolvedBase = path.resolve(basePath);
    const relativeToRoot = relativePath.replace(/^[/\\]+/, "");
    const resolvedTarget = path.resolve(resolvedBase, relativeToRoot);

    // Compared against `base + separator`, not the bare base: a plain prefix check would
    // accept a sibling directory whose name merely starts with the base name (base
    // "/srv/data" would let "/srv/dataEVIL/secret" through).
    if (!inside(resolvedTarget, resolvedBase)) {
        throw new AdapterError("local-filesystem", "path-validation", `Access denied: Illegal path traversal detected. Base: ${resolvedBase}, Target: ${resolvedTarget}`);
    }
    return resolvedTarget;
}

/**
 * `realExisting` of the shared module, with a loop of links refused like any other path that leaves
 * the base folder, as the `Access denied` the callers of this adapter look for.
 */
async function realExisting(target: string): Promise<string> {
    try {
        return await realPathOf(target);
    } catch (error) {
        if (error instanceof TooManyLinksError) throw new AdapterError("local-filesystem", "path-validation", `Access denied: ${error.message}`);
        throw error;
    }
}

/**
 * Resolves a remote path like `resolveLexicalPath` and refuses one that a symbolic link below the
 * base leads out of it, which a lexical check cannot see: a folder `jobs` that is a link to `/etc`
 * would let a write to `jobs/x` land in `/etc`. The real path of the parent folder is compared with
 * the real base, and with `follow` the real path of the target itself, for a call that opens or
 * lists what the path names. A call that only removes or replaces the entry, like a delete or a
 * new link, never follows it and checks the parent alone.
 */
async function resolveSafePath(basePath: string, relativePath: string, follow: "target" | "parent" = "target"): Promise<string> {
    const resolvedTarget = resolveLexicalPath(basePath, relativePath);
    const resolvedBase = path.resolve(basePath);
    if (resolvedTarget === resolvedBase) return resolvedTarget;

    const realBase = await realExisting(resolvedBase);
    const checked = [await realExisting(path.dirname(resolvedTarget))];
    if (follow === "target") checked.push(await realExisting(resolvedTarget));
    const outside = checked.find((real) => !inside(real, realBase));
    if (outside) {
        throw new AdapterError("local-filesystem", "path-validation", `Access denied: The path leads out of the base folder through a symbolic link. Base: ${realBase}, Target: ${outside}`);
    }
    return resolvedTarget;
}

/** Refuses a new link whose target leads out of the base folder, see `assertLinkStaysInside`. */
function linkLeaves(realBase: string, target: string, why: string): AdapterError {
    return new AdapterError("local-filesystem", "path-validation", `Access denied: The target ${JSON.stringify(target)} of the link ${why}. Base: ${realBase}`);
}

/**
 * Refuses a new link at `linkPath` whose target leads out of the real base folder. Every later read,
 * write, listing or run that follows the link would otherwise reach whatever it points at, like the
 * database of DBackup. The target is resolved the way the kernel follows it once the link exists: a
 * relative one from the real folder the link lies in, through every link on the way, an absolute one
 * as it is. A `..` after a folder is refused as well, since it climbs from wherever that folder leads
 * when the link is read, and a later link or an emptied folder there can change that, the same rule
 * `linkLeavesTarget` applies to a restore.
 */
async function assertLinkStaysInside(basePath: string, linkPath: string, target: string): Promise<void> {
    const realBase = await realExisting(path.resolve(basePath));
    if (target.trim() === "") throw linkLeaves(realBase, target, "is empty");
    let afterFolder = false;
    // The parts as the kernel of this platform reads them, see `pathParts`.
    for (const part of pathParts(target)) {
        if (part === "" || part === ".") continue;
        if (part === ".." && afterFolder) throw linkLeaves(realBase, target, "climbs with .. after a folder");
        if (part !== "..") afterFolder = true;
    }
    let lands: string;
    try {
        const seen = { links: 0, target };
        const root = path.parse(target).root;
        lands = path.isAbsolute(target)
            ? await walkParts(root, target.slice(root.length), seen)
            : await walkParts(await realExisting(path.dirname(linkPath)), target, seen);
    } catch (error) {
        if (error instanceof TooManyLinksError) throw linkLeaves(realBase, target, "runs through too many symbolic links");
        throw error;
    }
    if (!inside(lands, realBase)) throw linkLeaves(realBase, target, `leads out of the base folder to ${lands}`);
}

/**
 * The folder a write of a restore stays inside, besides the base folder, see
 * `UploadOptions.restoreRelativePath`. A link an earlier restore laid inside the base, like `x -> ..`,
 * stays inside the base too, yet leads a later write or link below it out of the folder of that
 * restore, into the files of another job. So the real paths of a restore are compared with the real
 * folder of the restore as well, like `resolveSafePath` does with the base.
 *
 * @returns The folder of the restore, undefined for a write of no restore
 */
async function checkedRestoreBase(
    basePath: string,
    remotePath: string,
    relativePath: string | undefined,
    follow: "target" | "parent"
): Promise<string | undefined> {
    if (relativePath === undefined) return undefined;
    let restoreBase: string;
    try {
        restoreBase = resolveLexicalPath(basePath, restoreFolderOf(remotePath, relativePath));
    } catch (error) {
        if (error instanceof AdapterError) throw error;
        throw new AdapterError("local-filesystem", "path-validation", `Access denied: ${error instanceof Error ? error.message : String(error)}`);
    }
    await resolveSafePath(restoreBase, relativePath, follow);
    return restoreBase;
}

/**
 * Walks a local source tree for collection: skipping what is excluded, reporting as it goes,
 * and stopping when asked.
 *
 * Deliberately separate from `list()`, which stays as it is. `list()` also serves retention,
 * integrity checks and the destination browser, where the tree is a flat directory of backup
 * files - none of this applies there, and a symbolic link has no meaning in that context.
 *
 * Uses `readdir` without `recursive`, one directory at a time, for two reasons that both
 * matter here. Node's recursive walk cannot be interrupted and reports nothing until it has
 * read everything, so a large source looked frozen and ignored a cancel. And it silently
 * refuses to descend into a symlinked directory, which is correct behaviour hidden behind a
 * flag - done explicitly, the link gets recorded on the way past instead of vanishing.
 */
async function walkLocalTree(
    basePath: string,
    startDir: string,
    options?: ListTreeOptions
): Promise<ListTreeResult> {
    const files: FileInfo[] = [];
    const pruned: PrunedDirectory[] = [];
    let directoriesRead = 0;

    const walk = async (relDir: string): Promise<void> => {
        options?.signal?.throwIfAborted();

        const currentDir = relDir ? path.join(startDir, relDir) : startDir;
        let entries;
        try {
            entries = await fs.readdir(currentDir, { withFileTypes: true });
        } catch (error) {
            // A directory that cannot be read at all is the walk's own root failing, or one
            // subtree the user has no access to. The root has to propagate so the caller can
            // report an unusable source; a subtree is skipped, matching every other adapter's
            // walker.
            if (relDir === "") throw error;
            return;
        }

        directoriesRead++;
        options?.onProgress?.({
            files: files.length,
            directories: directoriesRead,
            prunedDirectories: pruned.length,
            currentPath: relDir,
        });

        const subdirectories: string[] = [];
        for (const entry of entries) {
            const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
            const fullPath = path.join(currentDir, entry.name);

            // Checked before isDirectory(), because a Dirent for a link to a directory
            // answers isSymbolicLink() and nothing else - asking the other way round is how
            // these went missing in the first place.
            if (entry.isSymbolicLink()) {
                let target: string;
                try {
                    target = await fs.readlink(fullPath);
                } catch (error) {
                    // The link exists but its target cannot be read, which is not the same as
                    // a dangling link (readlink answers fine for those). Nothing to store, so
                    // it is reported as unsupported rather than dropped.
                    log.warn("Could not read symlink target", { path: childRel }, wrapError(error));
                    continue;
                }
                const stats = await fs.lstat(fullPath).catch(() => undefined);
                files.push({
                    name: entry.name,
                    path: path.relative(basePath, fullPath),
                    size: 0,
                    lastModified: stats?.mtime ?? new Date(0),
                    linkTarget: target,
                });
                continue;
            }

            if (entry.isDirectory()) {
                const pattern = canPruneDirectory(childRel, options?.excludePatterns);
                if (pattern) {
                    pruned.push({ path: childRel, pattern });
                    continue;
                }
                subdirectories.push(childRel);
                continue;
            }

            if (!entry.isFile()) continue;

            const stats = await fs.stat(fullPath).catch(() => undefined);
            if (!stats) continue;
            files.push({
                name: entry.name,
                path: path.relative(basePath, fullPath),
                size: stats.size,
                lastModified: stats.mtime,
            });
        }

        // Depth-first and serial. Local directory reads hit the page cache rather than a
        // network round trip, so there is nothing here for parallelism to hide.
        for (const child of subdirectories) await walk(child);
    };

    await walk("");
    return { files, pruned };
}

/**
 * The bytes of a file, at most the limit of the read, see `read-limit.ts`. Null when the file is
 * not there.
 */
async function readCappedBytes(config: { basePath: string }, remotePath: string, options?: StorageReadOptions): Promise<Buffer | null> {
    const limit = readLimitOf(options);
    try {
        const sourcePath = await resolveSafePath(config.basePath, remotePath);
        let handle: fs.FileHandle;
        try {
            handle = await fs.open(sourcePath, "r");
        } catch {
            return null;
        }
        try {
            assertReadSize((await handle.stat()).size, limit);
            // `end` is inclusive, so this reads at most `limit + 1` bytes, however the file grows.
            return await collectCapped(handle.createReadStream({ start: 0, end: limit, autoClose: false }), limit);
        } finally {
            await handle.close().catch(() => undefined);
        }
    } catch (error) {
        if (isFileTooLarge(error)) throw error;
        // Rethrow security errors
        if (error instanceof Error && error.message.includes("Access denied")) throw error;
        log.error("Local read failed", { remotePath }, wrapError(error));
        return null;
    }
}

export const LocalFileSystemAdapter: StorageAdapter = {
    id: "local-filesystem",
    type: "storage",
    name: "Local Filesystem",
    configSchema: LocalStorageSchema,

    async upload(config: { basePath: string }, localPath: string, remotePath: string, onProgress?: (percent: number) => void, onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void, options?: UploadOptions): Promise<boolean> {
        let destPath: string;
        try {
            destPath = await resolveSafePath(config.basePath, remotePath);
            await checkedRestoreBase(config.basePath, remotePath, options?.restoreRelativePath, "target");
        } catch (error: unknown) {
            log.error("Local upload security check failed", { basePath: config.basePath, remotePath }, wrapError(error));
            if (onLog && error instanceof Error) onLog(error.message, 'error', 'security');
            throw error; // Rethrow to fail explicitly
        }

        try {
            const destDir = path.dirname(destPath);

            await fs.mkdir(destDir, { recursive: true });

            // fs.copyFile does not support progress, so we use streams
            const fileStat = await fs.stat(localPath);
            const size = fileStat.size;
            let processed = 0;

            const sourceStream = createReadStream(localPath);
            const destStream = createWriteStream(destPath);

            if (onProgress) {
                sourceStream.on('data', (chunk) => {
                    processed += chunk.length;
                    const percent = size > 0 ? Math.round((processed / size) * 100) : 0;
                    onProgress(percent);
                });
            }

            await pipeline(sourceStream, destStream);
            return true;
        } catch (error: unknown) {
            log.error("Local upload failed", { localPath, remotePath }, wrapError(error));
            if (onLog && error instanceof Error) onLog(`Local upload failed: ${error.message}`, 'error', 'general', error.stack);
            return false;
        }
    },

    async downloadRange(
        config: { basePath: string },
        remotePath: string,
        start: number,
        end: number
    ): Promise<NodeJS.ReadableStream> {
        const sourcePath = await resolveSafePath(config.basePath, remotePath);
        // An empty range is legal - a zero-length file's archive entry produces one.
        if (end < start) return Readable.from([]);
        return createReadStream(sourcePath, { start, end });
    },

    async download(
        config: { basePath: string },
        remotePath: string,
        localPath: string,
        onProgress?: (processed: number, total: number) => void,
        _onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void
    ): Promise<boolean> {
        let sourcePath: string;
        try {
            sourcePath = await resolveSafePath(config.basePath, remotePath);
        } catch (error) {
             log.error("Local download security check failed", { basePath: config.basePath, remotePath }, wrapError(error));
             throw error;
        }

        try {
            try {
                await fs.access(sourcePath);
            } catch {
                log.warn("File not found for download", { sourcePath });
                return false;
            }

            const localDir = path.dirname(localPath);
            await fs.mkdir(localDir, { recursive: true });

            // Use streaming copy to track progress
            const fileStat = await fs.stat(sourcePath);
            const size = fileStat.size;
            let processed = 0;

            const sourceStream = createReadStream(sourcePath);
            const destStream = createWriteStream(localPath);

            if (onProgress) {
                sourceStream.on('data', (chunk) => {
                    processed += chunk.length;
                    onProgress(processed, size);
                });
            }

            await pipeline(sourceStream, destStream);
            return true;
        } catch (error) {
            log.error("Local download failed", { remotePath, localPath }, wrapError(error));
            return false;
        }
    },

    readConcurrency: STATELESS_READ_CONCURRENCY,

    async read(config: { basePath: string }, remotePath: string, options?: StorageReadOptions): Promise<string | null> {
        return textOf(await readCappedBytes(config, remotePath, options));
    },

    readBytes: readCappedBytes,

    async list(config: { basePath: string }, remotePath: string = ""): Promise<FileInfo[]> {
        try {
            const dirPath = await resolveSafePath(config.basePath, remotePath);
            await fs.access(dirPath);

            const entries = await fs.readdir(dirPath, { withFileTypes: true, recursive: true });

            const files: FileInfo[] = [];

            for (const entry of entries) {
                if (entry.isFile()) {
                    // With recursive: true, entry.name is just the filename and parentPath is its directory.
                    const fullPath = path.join(entry.parentPath, entry.name);
                    const relativePath = path.relative(config.basePath, fullPath);
                    // Retention or an upload can remove a file between readdir and stat. It is gone,
                    // so it is left out instead of failing the whole listing.
                    const stats = await fs.stat(fullPath).catch((error: NodeJS.ErrnoException) => {
                        if (error.code === "ENOENT") return null;
                        throw error;
                    });
                    if (!stats) continue;

                    files.push({
                        name: entry.name,
                        path: relativePath,
                        size: stats.size,
                        lastModified: stats.mtime
                    });
                }
            }
            return files;
        } catch (error) {
            if (error instanceof Error && error.message.includes("Access denied")) throw error;
            // A subfolder that does not exist yet is a legitimate empty-result case (no backups for this job yet).
            const nodeErr = error as NodeJS.ErrnoException;
            if (remotePath !== "" && nodeErr.code === "ENOENT") return [];
            // Any other error on a root listing or non-ENOENT failures: throw so the stats cache
            // keeps the last scanned values and sets scanError=true, preventing a false 0-byte snapshot.
            log.error("Local list failed", { remotePath }, wrapError(error));
            throw error;
        }
    },

    async listTree(config: { basePath: string }, remotePath: string = "", options?: ListTreeOptions): Promise<ListTreeResult> {
        const dirPath = await resolveSafePath(config.basePath, remotePath);
        try {
            await fs.access(dirPath);
        } catch {
            // A source path that is not there yet lists as empty, same as `list()` does for a
            // missing subfolder. The runner reports the empty collection either way.
            return { files: [], pruned: [] };
        }
        return walkLocalTree(path.resolve(config.basePath), dirPath, options);
    },

    async createSymlink(config: { basePath: string }, remotePath: string, target: string, options?: Pick<UploadOptions, "restoreRelativePath">): Promise<void> {
        const linkPath = await resolveSafePath(config.basePath, remotePath, "parent");
        await assertLinkStaysInside(config.basePath, linkPath, target);
        const restoreBase = await checkedRestoreBase(config.basePath, remotePath, options?.restoreRelativePath, "parent");
        if (restoreBase) await assertLinkStaysInside(restoreBase, linkPath, target);
        await fs.mkdir(path.dirname(linkPath), { recursive: true });
        // Replaced rather than merged. `symlink` fails on an existing path, and a restore that
        // stops at the first link the target already has is not a restore. `unlink` is used
        // deliberately instead of `rm -r`: it removes the link itself, never what it points
        // at, so re-running a restore cannot walk through an old link and delete real data.
        await fs.unlink(linkPath).catch(() => { });
        // `target` is written verbatim once it is known to stay inside. Resolving it would break every
        // relative link, which is the common case - `../../archive/cert1.pem` only means anything
        // from where it lives.
        await fs.symlink(target, linkPath);
    },

    async browseDirectories(config: { basePath: string }, subPath: string = ""): Promise<DirectoryBrowseEntry[]> {
        const dirPath = await resolveSafePath(config.basePath, subPath);
        let entries;
        try {
            entries = await fs.readdir(dirPath, { withFileTypes: true });
        } catch (error) {
            const nodeErr = error as NodeJS.ErrnoException;
            if (nodeErr.code === "ENOENT") return [];
            log.error("Local browseDirectories failed", { subPath }, wrapError(error));
            throw error;
        }
        return entries
            .filter((entry) => entry.isDirectory())
            .map((entry) => ({
                name: entry.name,
                path: subPath ? `${subPath}/${entry.name}` : entry.name,
            }));
    },

    async delete(config: { basePath: string }, remotePath: string): Promise<boolean> {
        try {
            const targetPath = await resolveSafePath(config.basePath, remotePath, "parent");
            try {
                await fs.lstat(targetPath);
            } catch {
                return true; // Already gone
            }

            await fs.unlink(targetPath);
            return true;
        } catch (error) {
             if (error instanceof Error && error.message.includes("Access denied")) throw error;
             log.error("Local delete failed", { remotePath }, wrapError(error));
             return false;
        }
    },

    async deleteEmptyFolder(config: { basePath: string }, remotePath: string): Promise<boolean> {
        const target = await resolveSafePath(config.basePath, remotePath, "parent");
        // The folder the destination is set to stays, whatever is in it.
        if (target === path.resolve(config.basePath)) return false;
        try {
            // Not recursive, so a folder that holds anything refuses.
            await fs.rmdir(target);
            return true;
        } catch {
            return false;
        }
    },

    async verifyChecksum(config: { basePath: string }, remotePath: string, checksums: { sha256?: string; md5?: string }): Promise<'passed' | 'failed' | 'unsupported'> {
        if (!checksums.sha256) return 'unsupported';
        try {
            const filePath = await resolveSafePath(config.basePath, remotePath);
            await fs.access(filePath);
            const actual = await calculateFileChecksum(filePath);
            return actual === checksums.sha256 ? 'passed' : 'failed';
        } catch {
            return 'unsupported';
        }
    },

    async ping(config: { basePath: string }, _host?: unknown, context?: ConnectivityContext): Promise<{ success: boolean; message: string }> {
        // A directory source is only read, and is often mounted read-only on purpose.
        const readOnly = context?.role === STORAGE_ROLES.SOURCE;
        try {
            await fs.access(config.basePath, readOnly ? fs.constants.R_OK : fs.constants.R_OK | fs.constants.W_OK);
            return { success: true, message: readOnly ? `Read access to ${config.basePath} verified` : `Access to ${config.basePath} verified` };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            return { success: false, message: `Access failed: ${message}` };
        }
    },

    async test(config: { basePath: string }): Promise<{ success: boolean; message: string }> {
        const ts = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
        const subdir = path.join(config.basePath, '.dbackup', 'test');
        const testFile = path.join(subdir, `connection-test-local-filesystem-${ts}`);
        let written = false;
        try {
            await fs.mkdir(subdir, { recursive: true });
            // On Windows, set the hidden attribute on .dbackup so it doesn't appear in File Explorer
            if (process.platform === 'win32') {
                await execFileAsync('attrib', ['+h', path.join(config.basePath, '.dbackup')]).catch(() => {});
            }

            // 1. Write
            await fs.writeFile(testFile, "Connection Test");
            written = true;

            // 2. Delete
            await fs.unlink(testFile);
            written = false;

            return { success: true, message: `Access to ${config.basePath} verified (Read/Write)` };
        } catch (error: unknown) {
             const message = error instanceof Error ? error.message : String(error);
             return { success: false, message: `Access failed: ${message}` };
        } finally {
            if (written) await fs.unlink(testFile).catch(() => {});
        }
    }
};
