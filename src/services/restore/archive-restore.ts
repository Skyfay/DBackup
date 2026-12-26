/**
 * Full restore of a seekable (manifest v2) archive, driven by byte ranges.
 *
 * Replaces the old combined-restore path, which downloaded the entire archive before
 * doing anything. Here the archive is opened remotely: on adapters with ranged reads only
 * the selected entries are ever transferred - restoring just the database out of a 60 GB
 * archive moves only the database's bytes. Adapters without ranges fall back to one full
 * download, which is exactly what the old path always cost.
 *
 * Selection is first-class: databases via the mapping, directory sources whole or as a
 * subset of paths. Nothing is extracted to disk as a whole - database dumps are staged one
 * at a time (peak disk = largest dump), directory files stream through a per-file stage
 * (peak disk = largest file).
 */

import { assertRestoreFolder, restoreDestination, safeRemoteJoin } from "@/lib/archive/remote-paths";
import { originOfBackup, mappingFolder, NO_RESTORE_FOLDER, OWNERS_NOT_RESTORED, restoredFileRefusal } from "./restore-targets";
import prisma from "@/lib/prisma";
import { STORAGE_ROLES } from "@/lib/core/storage-roles";
import { formatBytes } from "@/lib/utils";
import fs from "fs/promises";
import { createWriteStream } from "fs";
import crypto from "crypto";
import { pipeline } from "stream/promises";
import { StorageAdapter, AdapterConfig } from "@/lib/core/interfaces";
import { LogLevel, LogType, RESTORE_STAGES } from "@/lib/core/logs";
import { NotFoundError, ValidationError } from "@/lib/logging/errors";
import { openRow, type OpenDestination } from "@/services/sharing/destination-access";
import { findRestoreTarget } from "./restore-target";
import { shouldRestoreDatabase } from "@/lib/adapters/database/common/tar-utils";
import { createDestinationSessions } from "./destination-sessions";
import { forEachSnapshotFile } from "@/lib/archive/chain-source";
import { hashingStream } from "@/lib/archive/hashing";
import { untilAborted } from "@/lib/concurrency";
import { resolveTransferConcurrency } from "@/lib/adapters/transfer-concurrency";
import { resolveSelection } from "@/lib/archive/browse";
import { matchesAnyExcludePattern } from "@/lib/exclude-patterns";
import { summariseExcluded, formatExcludeSummary } from "@/lib/exclude-summary";
import { IndexFileLine, entryKey, metadataFromIndex, partitionSymlinks } from "@/lib/archive/types";
import { giveRecordedMode, privateTempPath } from "@/lib/private-temp-dir";
import { stripTrailingSlashes } from "@/lib/paths";
import { openArchiveForRestore } from "./file-restore";
import { restoreDatabases, type DatabaseMapping } from "./archive-restore-databases";
import type { RestoreInput } from "./types";
import type { SharedRunLogs } from "./run-logs";
import type { RestoreTracker } from "./restore-record";
import { ENTRY_THROUGH_LINK, LINK_LEAVES_TARGET, linkLeavesTarget, throughLinkOf } from "@/lib/archive/link-target";
import { reserveBeyondDeclared, reserveTempSpace, type TempSpaceReservation } from "./temp-space";

/**
 * Names one entry for the error list, as "<source label>/<path>".
 *
 * A directory source's label already ends in its remote path, which for a source rooted at
 * the top is just "/" - so a plain join produced "Scripts: //link" and read like a bug in
 * the path rather than a label followed by a file.
 */
function entryLabel(sourceLabel: string, filePath: string): string {
    return `${stripTrailingSlashes(sourceLabel)}/${filePath}`;
}

/** The path a file is written to, or its own path when it leaves its folder, which the write then reports. */
function remotePathOrRelative(basePath: string, relativePath: string): string {
    try {
        return safeRemoteJoin(basePath, relativePath);
    } catch {
        return relativePath;
    }
}

export interface ArchiveRestoreCallbacks {
    log: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void;
    updateDetail: (detail: string) => void;
    /** Sets the visible restore stage, so a file-only restore never shows "Restoring Databases". */
    setStage: (stage: string) => void;
    /** Moves the stage's progress bar, with an optional detail line. */
    updateProgress?: (percent: number, detail?: string) => void;
    /**
     * The customer's run and the provider's run of a customer's restore of a shared database, for
     * the lines they read apart. `log` writes to both.
     */
    sharedLogs?: SharedRunLogs;
    /** What the summary of the run tells, every database and folder with what it read. */
    record?: RestoreTracker;
    /** Aborts when the run is cancelled. The restore then ends what runs and throws the reason. */
    signal?: AbortSignal;
}

export interface ArchiveRestoreResult {
    status: "Success" | "Partial" | "Failed";
    restoredDatabases: string[];
    restoredDirectories: string[];
    errors: { entry: string; error: string }[];
}

interface DirectoryTarget {
    adapter: StorageAdapter;
    config: AdapterConfig;
    basePath: string;
    label: string;
    /** Whether the files go back where the directory source read them, the one place their owners are restored, see `metadataFromIndex`. */
    origin: boolean;
}

/**
 * The storage a directory is restored into, opened as the tenant that runs the restore sees it,
 * like every destination it reads or writes. The tenant of a shared destination never writes into
 * the folders of its customers, a customer only into its own, and nobody into a storage of another
 * tenant, whatever id and path the request names. A storage nobody shares is its plain adapter.
 *
 * The folder, when given, may not leave the connection, see `assertRestoreFolder`, which is checked
 * before the connection is opened.
 *
 * @throws Error "Restore target adapter not found" for an id the tenant may not use.
 */
export async function openDirectoryTarget(id: string, basePath?: string): Promise<OpenDestination> {
    if (basePath !== undefined) assertRestoreFolder(basePath);
    const found = await findRestoreTarget(id).catch((error: unknown) => {
        if (error instanceof NotFoundError) throw new Error("Restore target adapter not found");
        throw error;
    });
    return { ...found, ...(await openRow(found.row, found.mode)) };
}

/**
 * Restores selected databases and/or directory content from a v2 archive.
 *
 * Invoked by the restore pipeline as soon as the backup's metadata identifies a seekable
 * archive - before any download has happened. Mirrors the old combined-restore semantics
 * (selection conventions, per-item error collection, Success/Partial/Failed) so the
 * pipeline's status handling is unchanged.
 */
export async function restoreArchiveSnapshot(
    input: RestoreInput,
    callbacks: ArchiveRestoreCallbacks
): Promise<ArchiveRestoreResult> {
    const { log, updateDetail, setStage, signal } = callbacks;
    // The lines of the whole archive, which the run of a customer leaves out and the provider's run reads.
    const logFull = input.shared ? callbacks.sharedLogs?.provider : log;

    // Opens the archive remotely, reads the index (sidecar first), and verifies the chain
    // is complete - a missing sibling archive fails here, by name, before anything runs.
    const archive = await openArchiveForRestore(input.storageConfigId, input.file, input.keyOverride, input.shared?.copyTenantId);
    // The restore of a customer reads the index whose proof was checked before, see `SharedRestore.indexSha256`.
    if (input.shared?.indexSha256 && archive.indexSha256 !== input.shared.indexSha256) {
        await archive.dispose();
        throw new ValidationError("The backup changed at its destination since it was checked, so it is not restored. Try again.");
    }
    callbacks.record?.opened(archive.ranged);

    try {
        signal?.throwIfAborted();
        const index = archive.index;
        log(
            archive.ranged
                ? "Archive opened with ranged reads - only the selected entries will be transferred."
                : "Destination cannot serve byte ranges - the archive is fetched once in full.",
            'info'
        );
        // The run of a customer says nothing about the rest of the archive of the server.
        if (logFull) {
            if (index.deps.length > 0) {
                logFull(`Incremental snapshot - restore reads from ${index.deps.length + 1} archives of its chain.`, 'info');
            }
            logFull(`Archive contains ${index.databases.length} database(s) and ${index.directories.length} directory source(s).`, 'info');
        }

        // ── Selection (identical conventions to the old path) ────────────────
        // A scope of 'databases' or 'files' means the other half was deliberately left out
        // of this restore. It is not the same as selecting none of its entries: the
        // excluded half is not reported as skipped and does not turn the result Partial,
        // because the request never asked for it.
        const scope = input.scope ?? 'all';
        const wantsDatabases = scope !== 'files';
        const wantsFiles = scope !== 'databases';

        const dbMapping = Array.isArray(input.databaseMapping)
            ? input.databaseMapping as DatabaseMapping
            : undefined;
        // No mapping provided at all = restore every database entry, matching every v1
        // adapter's own convention in shouldRestoreDatabase().
        const selectedDbNames = !wantsDatabases
            ? []
            : dbMapping && dbMapping.length > 0
                ? index.databases.map((d) => d.name).filter((name) => shouldRestoreDatabase(name, dbMapping))
                : index.databases.map((d) => d.name);

        const dirMapping = input.directoryMapping ?? [];
        const selectedDirs = !wantsFiles
            ? []
            : dirMapping.length > 0
                ? index.directories.filter((d) => dirMapping.some((m) => m.entryId === d.src && m.selected))
                : index.directories;

        if (selectedDbNames.length === 0 && selectedDirs.length === 0) {
            throw new Error("No entries selected for restore");
        }

        // A customer's run never hints at what else the archive of the server holds.
        if (scope !== 'all' && logFull) {
            logFull(
                scope === 'databases'
                    ? "Scope: databases only - the archive's directory sources are left untouched."
                    : "Scope: files only - the archive's databases are left untouched.",
                'info'
            );
        }

        const restoredDatabases: string[] = [];
        const restoredDirectories: string[] = [];
        /** Sources where some files arrived and some did not - enough to rule out "Failed". */
        const partiallyRestoredDirectories = new Set<string>();
        const errors: { entry: string; error: string }[] = [];

        // ── Databases ─────────────────────────────────────────────────────────
        if (selectedDbNames.length > 0) {
            setStage(RESTORE_STAGES.RESTORING_DATABASES);
            await restoreDatabases(input, archive, selectedDbNames, dbMapping, restoredDatabases, errors, callbacks);
        }

        // ── Directory sources ─────────────────────────────────────────────────
        if (selectedDirs.length > 0) {
            setStage(RESTORE_STAGES.RESTORING_FILES);
            // Resolve every target up front, so a misconfigured source is reported before
            // any bytes move rather than midway through.
            const targets = new Map<string, DirectoryTarget>();
            const excludePatterns = (input.excludePatterns ?? []).filter((p) => p.trim().length > 0);
            const workItems: { src: string; file: IndexFileLine }[] = [];
            const perSourceTotals = new Map<string, number>();
            const labels = new Map(index.directories.map((d) => [d.src, d.label]));
            /** Files of a source refused before anything was read, see `restoredFileRefusal`. */
            const refusedFiles = new Map<string, number>();
            // Entries below a link of the same backup, see `throughLinkOf`.
            const throughLink = throughLinkOf(index.files);

            for (const dir of selectedDirs) {
                signal?.throwIfAborted();
                // The picked mapping of the source, the one the preflight checked, never another
                // mapping of the same source that was left out.
                const mappingEntry = dirMapping.find((m) => m.entryId === dir.src && m.selected);
                if (!mappingEntry?.targetConfigId) {
                    errors.push({ entry: `directory:${dir.label}`, error: "No restore target specified" });
                    log(`Skipping directory '${dir.label}': no restore target specified`, 'warning', 'storage');
                    continue;
                }

                // The same folder the check of the targets read, never the label of the archive.
                const basePath = mappingFolder(mappingEntry);
                if (basePath === null) {
                    errors.push({ entry: `directory:${dir.label}`, error: NO_RESTORE_FOLDER });
                    log(`Skipping directory '${dir.label}': ${NO_RESTORE_FOLDER}`, 'warning', 'storage');
                    continue;
                }
                let intoDestination = true;
                let targetAdapterId: string | undefined;
                try {
                    const target = await openDirectoryTarget(mappingEntry.targetConfigId, basePath);
                    intoDestination = target.row.storageRole === STORAGE_ROLES.DESTINATION;
                    targetAdapterId = target.row.adapterId;
                    // The source the request maps, like the check of the targets reads it, see `mappingTargets`.
                    const source = await prisma.jobSource.findUnique({ where: { id: mappingEntry.entryId }, select: { configId: true, path: true } });
                    targets.set(dir.src, {
                        adapter: target.adapter,
                        config: target.config,
                        basePath,
                        label: `${target.row.name}:${basePath}`,
                        origin: await originOfBackup({ ...input, indexSha256: archive.indexSha256 }, mappingEntry.entryId, source, mappingEntry.targetConfigId, basePath, target.row.adapterId),
                    });
                } catch (e: unknown) {
                    const message = e instanceof Error ? e.message : String(e);
                    errors.push({ entry: `directory:${dir.label}`, error: message });
                    log(`Failed to resolve restore target for '${dir.label}': ${message}`, 'error', 'storage');
                    continue;
                }

                // A subset of paths when the user picked one, the whole source otherwise.
                const selectedFiles = mappingEntry.paths && mappingEntry.paths.length > 0
                    ? resolveSelection(index, dir.src, mappingEntry.paths)
                    : index.files.filter((f) => f.src === dir.src);
                if (!targets.get(dir.src)?.origin && selectedFiles.some((f) => f.u !== undefined || f.g !== undefined)) {
                    log(`${dir.label}: ${OWNERS_NOT_RESTORED}`, 'warning', 'storage');
                }

                // Excluded files are dropped here rather than counted as failures: they were
                // never meant to be written, so they must not colour the run's status.
                const files: IndexFileLine[] = [];
                const excluded: { path: string; size: number }[] = [];
                for (const file of selectedFiles) {
                    if (excludePatterns.length > 0 && matchesAnyExcludePattern(file.p, excludePatterns)) {
                        excluded.push({ path: file.p, size: file.s });
                        continue;
                    }
                    // An entry below a link of the same backup is never written, see `throughLinkOf`.
                    if (throughLink(dir.src, file.p)) {
                        errors.push({ entry: entryLabel(dir.label, file.p), error: ENTRY_THROUGH_LINK });
                        refusedFiles.set(dir.src, (refusedFiles.get(dir.src) ?? 0) + 1);
                        log(`'${file.p}' of '${dir.label}' was not restored: ${ENTRY_THROUGH_LINK}.`, 'warning', 'storage');
                        continue;
                    }
                    // A file only a platform admin restores is named as an error and never read.
                    const refusal = restoredFileRefusal(remotePathOrRelative(basePath, file.p), input.caller, intoDestination, targetAdapterId);
                    if (refusal) {
                        errors.push({ entry: entryLabel(dir.label, file.p), error: refusal });
                        refusedFiles.set(dir.src, (refusedFiles.get(dir.src) ?? 0) + 1);
                        continue;
                    }
                    files.push(file);
                }

                perSourceTotals.set(dir.src, files.length);
                for (const file of files) workItems.push({ src: dir.src, file });

                log(
                    `Directory '${dir.label}': restoring ${files.length} of ${dir.fileCount} file(s) to ${targets.get(dir.src)!.label}`,
                    'info', 'storage'
                );

                // Which patterns took what, expandable in the log viewer. Grouped per pattern
                // rather than listed per file, so a source with thousands of matches does not
                // put thousands of lines into the execution record.
                if (excluded.length > 0) {
                    const { message, details } = formatExcludeSummary(summariseExcluded(excluded, excludePatterns));
                    log(`${dir.label}: ${message}`, 'info', 'storage', details);
                }
            }

            callbacks.record?.planFolders(selectedDirs.map((dir) => {
                const items = workItems.filter((item) => item.src === dir.src);
                return {
                    id: dir.src,
                    label: dir.label,
                    target: targets.get(dir.src)?.label ?? "",
                    adapterId: targets.get(dir.src)?.adapter.id ?? null,
                    total: items.length,
                    totalBytes: items.reduce((sum, item) => sum + (item.file.s ?? 0), 0),
                    failed: !targets.has(dir.src),
                };
            }));
            // Many small files share one bundle, which is read once.
            const readEntries = new Set<string>();
            const countRead = (file: IndexFileLine) => {
                if (file.n === undefined) return;
                const key = entryKey(file.a, file.n);
                if (readEntries.has(key)) return;
                readEntries.add(key);
                callbacks.record?.read(index.entries.get(key)?.size ?? 0);
            };

            const perSourceDone = new Map<string, number>();
            const perSourceFailed = new Map<string, number>();
            /**
             * Symbolic links the destination cannot hold, counted apart from failures.
             *
             * They still make the run Partial - something in the snapshot is not there - but
             * calling them failures in the summary would read as "the upload broke", when the
             * truth is that this destination has no such thing as a symbolic link.
             */
            const perSourceSkippedLinks = new Map<string, number>();
            let done = 0;
            // Bytes as well as a file count, so a restore reads like the backup that produced it.
            // The sizes are already in the index, they were simply never added up here - a restore
            // of one huge file otherwise looked frozen at "0/1".
            const totalBytes = workItems.reduce((sum, item) => sum + (item.file.s ?? 0), 0);
            let doneBytes = 0;
            const detailText = () => (totalBytes > 0
                ? `Files: ${done}/${workItems.length} restored, ${formatBytes(doneBytes)}/${formatBytes(totalBytes)}`
                : `Files: ${done}/${workItems.length} restored`);

            // Files stream and stage independently, so several transfer at once - this is the
            // network round-trip win the user sees restoring to S3/R2. An adapter that cannot
            // use parallel writes (Dropbox serialises them) caps it, so the setting never
            // forces a destination into a retry queue.
            // Write-back stages each file independently, so several run at once - the round-trip
            // win when restoring to a network destination. Each target states how many it can take;
            // the files of every target share one pipeline, so the smallest wins. Anything else
            // would push a rate-limited destination past what it said it could handle in order to
            // keep a faster one busy.
            const concurrency = Math.min(
                ...[...targets.values()].map((t) => resolveTransferConcurrency(t.adapter.id, t.config)),
            );
            // Links have no entry to read and are recreated after every file has landed, the
            // same order extractArchiveFrom() uses and for the same security reason.
            const { payloads, symlinks } = partitionSymlinks(workItems);

            // Each file is staged whole before its upload and removed after it, `concurrency` at once.
            // The space stays promised to this restore until it ends, see `reserveTempSpace`.
            const space = await reserveTempSpace(payloads.map(({ file }) => file.s ?? 0), concurrency);

            let sessions: ReturnType<typeof createDestinationSessions>;
            try {
                sessions = createDestinationSessions(concurrency, log);
            } catch (error) {
                space.release();
                throw error;
            }
            try {
                await forEachSnapshotFile(archive, payloads, async (file, content, size) => {
                    const target = targets.get(file.src)!;
                    // In the private folder, since the file is restored data, decrypted.
                    const stagePath = await privateTempPath(`restore-${process.pid}-${crypto.randomUUID()}`);
                    const metadata = metadataFromIndex(file, target.origin);
                    let digest: string | undefined;
                    let beyond: TempSpaceReservation | undefined;

                    try {
                        beyond = await reserveBeyondDeclared(size, file.s);
                        await pipeline(content, hashingStream((d) => { digest = d; }), createWriteStream(stagePath, { flags: "wx" }), { signal });
                        // The mode the archive recorded, see `giveRecordedMode`, which an upload like rsync -a keeps.
                        await giveRecordedMode(stagePath, metadata?.mode);
                        countRead(file);

                        // For unencrypted archives this is the only integrity check the file
                        // gets - there is no AEAD tag protecting its bytes.
                        if (file.h && digest && digest !== file.h) {
                            throw new Error(`Checksum mismatch: expected ${file.h}, got ${digest}`);
                        }

                        const { remotePath, restoreRelativePath } = restoreDestination(target.basePath, file.p);
                        // Forward the adapter's own warnings and errors (a rate-limit retry, a real
                        // rejection) into the restore log; the per-file "started/finished" info is
                        // dropped so a large restore does not bury the history.
                        signal?.throwIfAborted();
                        // A cancel does not wait for the upload, closing its session below ends it.
                        const uploadOk = await untilAborted(sessions.upload(
                            target, stagePath, remotePath,
                            (msg, level, type, details) => { if (level && level !== 'info') log(`${file.p}: ${msg}`, level, type ?? 'storage', details); },
                            { ...metadata, restoreRelativePath }
                        ), signal);
                        if (!uploadOk) {
                            throw new Error(`Adapter '${target.adapter.id}' rejected the upload`);
                        }

                        perSourceDone.set(file.src, (perSourceDone.get(file.src) ?? 0) + 1);
                        callbacks.record?.folderEntry(file.src, "restored", file.s ?? 0);
                    } catch (e: unknown) {
                        // A file a cancel stopped is no failed one, and no further one follows.
                        signal?.throwIfAborted();
                        const message = e instanceof Error ? e.message : String(e);
                        perSourceFailed.set(file.src, (perSourceFailed.get(file.src) ?? 0) + 1);
                        callbacks.record?.folderEntry(file.src, "failed", 0);
                        errors.push({ entry: entryLabel(labels.get(file.src) ?? file.src, file.p), error: message });
                        log(`Failed to restore '${file.p}' to ${target.label}: ${message}`, 'error', 'storage');
                    } finally {
                        await fs.unlink(stagePath).catch(() => { });
                        beyond?.release();
                    }

                    done++;

                    doneBytes += file.s ?? 0;
                    updateDetail(detailText());
                }, concurrency, signal);

                // Symbolic links, once every regular file is in place.
                for (const { src, file } of symlinks) {
                    signal?.throwIfAborted();
                    const target = targets.get(src)!;
                    const label = labels.get(src) ?? src;
                    const link = `'${file.p}' -> '${file.lnk}'`;

                    // A link that leads out of the folder of the restore is never laid, see
                    // `link-target.ts`. Skipped like one the destination cannot hold, and named.
                    if (linkLeavesTarget(file.p, file.lnk, (resolved) => throughLink(src, resolved))) {
                        perSourceSkippedLinks.set(src, (perSourceSkippedLinks.get(src) ?? 0) + 1);
                        callbacks.record?.folderEntry(src, "skipped", 0);
                        errors.push({ entry: entryLabel(label, file.p), error: LINK_LEAVES_TARGET });
                        log(`Symbolic link ${link} was not restored: ${LINK_LEAVES_TARGET}.`, 'warning', 'storage');
                        done++;
                        doneBytes += file.s ?? 0;
                        updateDetail(detailText());
                        continue;
                    }

                    // A destination without symbolic links is a capability limit, not a
                    // transfer that went wrong: retrying it will never behave differently.
                    // Said once, at warning level, and with the destinations that do work -
                    // the run still reports Partial, which is what carries the weight.
                    if (!target.adapter.createSymlink) {
                        const reason = `${target.label} cannot store symbolic links`;
                        perSourceSkippedLinks.set(src, (perSourceSkippedLinks.get(src) ?? 0) + 1);
                        callbacks.record?.folderEntry(src, "skipped", 0);
                        errors.push({ entry: entryLabel(label, file.p), error: reason });
                        log(
                            `Symbolic link ${link} was not restored: ${reason}. Restore to a local path, `
                            + `over SFTP, or as a .tar.gz download to keep symbolic links.`,
                            'warning', 'storage'
                        );
                        done++;
                        doneBytes += file.s ?? 0;
                        updateDetail(detailText());
                        continue;
                    }

                    try {
                        const { remotePath, restoreRelativePath } = restoreDestination(target.basePath, file.p);
                        await target.adapter.createSymlink(target.config, remotePath, file.lnk, { restoreRelativePath });
                        perSourceDone.set(src, (perSourceDone.get(src) ?? 0) + 1);
                        callbacks.record?.folderEntry(src, "restored", 0);
                    } catch (e: unknown) {
                        const message = e instanceof Error ? e.message : String(e);
                        perSourceFailed.set(src, (perSourceFailed.get(src) ?? 0) + 1);
                        callbacks.record?.folderEntry(src, "failed", 0);
                        errors.push({ entry: entryLabel(label, file.p), error: message });
                        log(`Failed to restore symbolic link ${link} to ${target.label}: ${message}`, 'error', 'storage');
                    }

                    done++;

                    doneBytes += file.s ?? 0;
                    updateDetail(detailText());
                }
            } finally {
                space.release();
                await sessions.close();
                callbacks.record?.endFolders();
            }

            for (const dir of selectedDirs) {
                if (!targets.has(dir.src)) continue; // target resolution already failed above
                const failed = (perSourceFailed.get(dir.src) ?? 0) + (refusedFiles.get(dir.src) ?? 0);
                const skippedLinks = perSourceSkippedLinks.get(dir.src) ?? 0;
                const restored = perSourceDone.get(dir.src) ?? 0;
                if (failed === 0 && skippedLinks === 0) {
                    restoredDirectories.push(dir.src);
                    log(`Directory restored: ${dir.label} (${restored} file(s))`, 'success', 'storage');
                } else {
                    // A source counts as partly restored when some of its files did land, so a
                    // single rejected file cannot make the whole run look like nothing arrived.
                    if (restored > 0) partiallyRestoredDirectories.add(dir.src);

                    // Split apart, because they mean different things to whoever reads this. A
                    // failure is worth investigating; a skipped link is this destination being
                    // what it is, and no amount of retrying changes it.
                    const parts = [`${restored} of ${perSourceTotals.get(dir.src)} entr(ies) restored`];
                    if (failed > 0) parts.push(`${failed} failed`);
                    if (skippedLinks > 0) {
                        parts.push(`${skippedLinks} symbolic link(s) skipped - ${targets.get(dir.src)!.label} cannot store them`);
                    }
                    log(`Directory '${dir.label}': ${parts.join(', ')}`, failed > 0 ? 'error' : 'warning', 'storage');
                }
            }
        }

        const totalSelected = selectedDbNames.length + selectedDirs.length;
        const fullyRestored = restoredDatabases.length + restoredDirectories.length;
        // "Failed" has to mean nothing at all was written. Judging a directory source as all
        // or nothing turned 129 of 130 restored files into a failed run that claimed no entries
        // could be restored - which was both wrong and alarming.
        const anythingRestored = fullyRestored > 0 || partiallyRestoredDirectories.size > 0;
        const status: ArchiveRestoreResult["status"] =
            !anythingRestored ? "Failed" : fullyRestored < totalSelected ? "Partial" : "Success";

        return { status, restoredDatabases, restoredDirectories, errors };
    } finally {
        await archive.dispose();
    }
}
