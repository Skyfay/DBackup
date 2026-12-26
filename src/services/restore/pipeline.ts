import { randomUUID } from "crypto";
import prisma from "@/lib/prisma";
import { registry } from "@/lib/core/registry";
import { withHost } from "@/lib/transport";
import { withHostSignal } from "@/lib/transport/abortable-host";
import { runAdapterTest } from "@/lib/transport/adapter-invoke";
import { DatabaseAdapter, BackupMetadata } from "@/lib/core/interfaces";
import { resolveAdapterConfig } from "@/lib/adapters/config-resolver";
import { compareVersions, formatDuration, formatBytes } from "@/lib/utils";
import { privateTempPath, PRIVATE_FILE_MODE } from "@/lib/private-temp-dir";
import path from "path";
import fs from "fs";
import { pipeline } from "stream/promises";
import { createWriteStream } from "fs";
import { createNoFollowReadStream } from "@/lib/server/no-follow";
import { Transform } from "stream";
import { createDecryptionStream } from "@/lib/crypto/stream";
import { getDecompressionStream, CompressionType } from "@/lib/crypto/compression";
import { LogEntry, LogLevel, LogType, RESTORE_STAGES } from "@/lib/core/logs";
import { isMultiDbTar, readTarManifest } from "@/lib/adapters/database/common/tar-utils";
import { resolveSqliteTargetPath } from "@/lib/adapters/database/sqlite/restore";
import { logger } from "@/lib/logging/logger";
import { wrapError, getErrorMessage, ServiceError } from "@/lib/logging/errors";
import { verifyFileChecksum } from "@/lib/crypto/checksum";
import { notify } from "@/services/notifications/system-notification-service";
import { NOTIFICATION_EVENTS } from "@/lib/notifications";
import { registerExecution, unregisterExecution } from "@/lib/execution/abort";
import { endedByAbort, untilAborted } from "@/lib/concurrency";
import { processQueue } from "@/lib/execution/queue-manager";
import type { RestoreInput } from "./types";
import { resolveDecryptionKey } from "./smart-recovery";
import { wholeFileKeyRefusal } from "@/services/backup/config-key-lock";
import { reserveTempSpace, reserveTempSpaceUpTo, tempSpaceRefusal, type TempSpaceReservation } from "./temp-space";
import { assertEncryptionKept } from "./recorded-encryption";
import { restoreArchiveSnapshot } from "./archive-restore";
import { openDestination } from "@/services/sharing/destination-access";
import { createRestoreLogs, type ProviderRun } from "./run-logs";
import { versionShown } from "./shared-restore-log";
import { createRestoreTracker } from "./restore-record";
import { FOLLOWS_KEY } from "@/lib/execution/follower-runs";
import { byteLimit, DamagedBackupError, legacyInflateLimit } from "@/lib/archive/limits";
import { readSidecarText } from "@/lib/adapters/storage/common/read-sidecar";
import { isFileTooLarge } from "@/lib/adapters/storage/common/read-limit";

const svcLog = logger.child({ service: "RestoreService" });

/**
 * What a restore notification says of the backup. A customer's restore names their database
 * alone, since it reaches the customer's channels too: never the archive or the destination of
 * the server.
 */
function backupFacts(input: RestoreInput, storageName: string | undefined) {
    return input.shared
        ? { targetDatabase: input.shared.databaseName, backupFile: input.shared.databaseName }
        : { targetDatabase: input.targetDatabaseName, backupFile: path.basename(input.file), storageName };
}

/** What a customer's run and notification say of an error, whose text can name the archive or the server. */
const sharedFailure = (databaseName: string) => `The restore of ${databaseName} stopped with an error.`;

/**
 * The full restore pipeline run as a background task.
 * Handles: download → checksum → decrypt → decompress → multi-db detect → adapter restore.
 *
 * State (executionId, log buffer, stage, progress) is shared across all phases via closures.
 * A customer's restore of a shared database also writes the provider's run, with the whole log.
 */
export async function runRestorePipeline(executionId: string, input: RestoreInput, providerRun: ProviderRun | null = null): Promise<void> {
    const { storageConfigId, file, targetSourceId, targetDatabaseName, databaseMapping, privilegedAuth } = input;
    let tempFile: string | null = null;
    // The temporary space the whole-file passes below were promised, given back in the `finally`.
    const tempSpaces: TempSpaceReservation[] = [];
    const restoreStartTime = Date.now();
    const abortController = registerExecution(executionId);
    const { signal } = abortController;
    // Cancel in the provider's History stops the same restore.
    if (providerRun) registerExecution(providerRun.id, abortController);

    // What the log calls the backup. A customer's run names its database, never the archive.
    const shownFile = input.shared ? `the backup of ${input.shared.databaseName}` : file;

    // State
    let currentProgress = 0;
    let currentStage = "Initializing";
    let currentDetail: string | null = null;
    const stageStartTimes = new Map<string, number>();
    stageStartTimes.set("Initializing", Date.now());
    // The server the backup goes to, so the History page names the restore after it.
    let target: { id: string; name: string; adapterId: string } | null = null;

    const progress = () => ({ progress: currentProgress, stage: currentStage, detail: currentDetail });
    // What the summary of the run tells: where it read from, how much, and every database and folder.
    const record = createRestoreTracker();
    const logs = createRestoreLogs({
        executionId,
        shared: Boolean(input.shared),
        providerRun,
        stage: () => currentStage,
        // A customer's run keeps the name of the server they see, never the id of its connection.
        metadata: () => ({
            ...progress(),
            ...(target ? { target: input.shared ? { name: target.name, adapterId: target.adapterId } : target } : {}),
            ...(input.shared ? { restoreOf: { database: input.shared.databaseName } } : {}),
            restore: record.view(Boolean(input.shared)),
        }),
        providerMetadata: () => ({
            ...progress(),
            ...(target ? { target } : {}),
            restoreOf: { database: input.shared?.databaseName, customer: providerRun?.customer },
            restore: record.view(false),
            [FOLLOWS_KEY]: executionId,
        }),
    });
    const { log } = logs;
    if (input.shared) {
        logs.split(
            `Starting restore of ${input.shared.databaseName}`,
            `Starting restore of ${input.shared.databaseName} for ${providerRun?.customer ?? "a customer"} out of ${path.basename(file)}`
        );
    } else {
        log(`Starting restore for ${path.basename(file)}`);
    }

    const setStage = (stage: string) => {
        // Log duration of previous stage
        const prevStart = stageStartTimes.get(currentStage);
        if (prevStart && currentStage !== stage) {
            const durationMs = Date.now() - prevStart;
            const isTerminal = stage === "Cancelled" || stage === "Failed";
            const durationEntry: LogEntry = {
                timestamp: new Date().toISOString(),
                message: isTerminal
                    ? `${currentStage} aborted (${formatDuration(durationMs)})`
                    : `${currentStage} completed (${formatDuration(durationMs)})`,
                level: isTerminal ? 'warning' : 'success',
                type: 'general',
                stage: currentStage,
                durationMs
            };
            logs.add(durationEntry);
        }

        currentStage = stage;
        currentDetail = null;
        currentProgress = 0;
        stageStartTimes.set(stage, Date.now());
        void logs.flush(true);
    };

    const updateDetail = (detail: string) => {
        currentDetail = detail;
        void logs.flush();
    };

    // Pre-resolve names for notification context (available in catch)
    let resolvedSourceName: string | undefined;
    let resolvedSourceType: string | undefined;
    let resolvedStorageName: string | undefined;

    // Every way a restore ends Failed tells the channels. A customer's restore says it in neutral
    // words, since the error can name its archive or the server.
    const notifyFailure = (error: string, fallbackName?: string) => {
        notify({
            eventType: NOTIFICATION_EVENTS.RESTORE_FAILURE,
            data: {
                sourceName: resolvedSourceName ?? fallbackName ?? targetSourceId,
                databaseType: resolvedSourceType,
                ...backupFacts(input, resolvedStorageName),
                error: input.shared ? sharedFailure(input.shared.databaseName) : error,
                duration: Date.now() - restoreStartTime,
                executionId,
                timestamp: new Date().toISOString(),
            },
        }).catch(() => {});
    };

    try {
        if (!file) {
            throw new Error("Missing file");
        }

        log(`Initiating restore process...`, 'info');

        // 1. Get Storage Adapter
        // Says which part is missing, or why the destination cannot be opened.
        const storage = await openDestination(storageConfigId, input.shared?.copyTenantId);
        const storageConfig = storage.row;
        resolvedStorageName = storageConfig.name;
        record.from(storageConfig.name, storageConfig.adapterId);
        record.archive(file);

        const storageAdapter = storage.adapter;

        // 2. Get Source Adapter (optional - a directory-only archive has no database target;
        // the v2 archive path resolves its own target when the archive turns out to contain
        // database entries. Kept here too since v1 archives still expect it resolved up
        // front, and it doubles as the version-compat check below.)
        let sourceConfig: Awaited<ReturnType<typeof prisma.adapterConfig.findUnique>> | null = null;
        let sourceAdapter: DatabaseAdapter | undefined;
        if (targetSourceId) {
            sourceConfig = await prisma.adapterConfig.findUnique({ where: { id: targetSourceId } });
            if (!sourceConfig || sourceConfig.type !== "database") {
                throw new Error("Source adapter not found");
            }
            resolvedSourceName = sourceConfig.name;
            resolvedSourceType = sourceConfig.adapterId;
            target = { id: sourceConfig.id, name: sourceConfig.name, adapterId: sourceConfig.adapterId };

            sourceAdapter = registry.get(sourceConfig.adapterId) as DatabaseAdapter;
            if (!sourceAdapter) {
                throw new Error("Source impl missing");
            }
        }

        // 3. Read the backup's metadata, then either download it whole (v1) or restore it
        //    by byte range (v2). The stage is entered before the metadata read because the
        //    read itself fetches the sidecar - but the message waits until we know which
        //    path this is, so it never claims a download that will not happen.
        setStage(RESTORE_STAGES.DOWNLOADING);
        logs.split(`Reading backup metadata: ${shownFile}...`, `Reading backup metadata: ${file}...`);
        // A name of its own per restore, so two restores of the same file never share one, in the
        // private folder, since the download, its decrypted and its unpacked form are the data of
        // the databases, see `privateTempDir`.
        tempFile = await privateTempPath(`${randomUUID()}-${path.basename(file)}`);

        const sConf = await resolveAdapterConfig(storageConfig) as any;

        // --- METADATA & COMPRESSION/ENCRYPTION CHECK ---
        let isEncrypted = false;
        let encryptionMeta: BackupMetadata['encryption'] = undefined;
        let compressionMeta: CompressionType | undefined = undefined;
        let expectedChecksum: string | undefined = undefined;
        let seekableArchive = false;
        // The job the metadata names, only for the warning about a plain backup without a run.
        let metaJobId: unknown;

        try {
            const metaRemotePath = file + ".meta.json";
            // Bounded, see `readSidecarText`. A `.meta.json` past the limit fails the restore below.
            const metaContent = await readSidecarText(storageAdapter, sConf, metaRemotePath);

            if (metaContent) {
                const metadata = JSON.parse(metaContent);
                metaJobId = metadata?.jobId;

                if (metadata.archive?.formatVersion === 2) {
                    // Seekable archive - restored by byte range below, never by full
                    // download. Its encryption/compression is per entry inside the
                    // archive, so the whole-file passes of this pipeline do not apply.
                    seekableArchive = true;
                    log("Detected seekable (v2) archive.", 'info');
                }

                // LEGACY-FORMAT(read): The encryption, compression and checksum fields below only exist on
                // database backups written before the seekable archive.
                if (!seekableArchive && metadata.encryption && metadata.encryption.enabled) {
                    isEncrypted = true;
                    encryptionMeta = metadata.encryption;
                    log("Detected encrypted backup.", 'info');
                }
                if (!seekableArchive && metadata.compression && metadata.compression !== 'NONE') {
                    compressionMeta = metadata.compression;
                    log(`Detected ${compressionMeta} compression.`, 'info');
                }
                if (!seekableArchive && metadata.checksum) {
                    expectedChecksum = metadata.checksum;
                    log(`Checksum found in metadata (SHA-256).`, 'info');
                }

                // Version Check (informational - hard guard already done in preflight).
                // Only meaningful when a database target was actually resolved above.
                record.versions({ backup: typeof metadata.engineVersion === "string" ? metadata.engineVersion : null });
                if (metadata.engineVersion && sourceConfig && sourceAdapter) {
                    const usageConfig = { ...(await resolveAdapterConfig(sourceConfig) as any) };
                    if (privilegedAuth) {
                        usageConfig.privilegedAuth = privilegedAuth;
                        if (privilegedAuth.user) usageConfig.user = privilegedAuth.user;
                        if (privilegedAuth.password) usageConfig.password = privilegedAuth.password;
                    }

                    try {
                        const test = await runAdapterTest(sourceAdapter, usageConfig);
                        if (test?.success && test.version) {
                            record.versions({ target: test.version });
                            // A customer's run reads the versions by their number, without the build and system of the server.
                            const [backupShown, targetShown] = [versionShown(metadata.engineVersion), versionShown(test.version)];
                            logs.split(
                                `Compatibility Check: Backup Version [${backupShown}] vs Target [${targetShown}]`,
                                `Compatibility Check: Backup Version [${metadata.engineVersion}] vs Target [${test.version}]`,
                                'info'
                            );
                            if (compareVersions(metadata.engineVersion, test.version) > 0) {
                                logs.split(
                                    `WARNING: You are restoring a newer version backup (${backupShown}) to an older database (${targetShown}). This might fail.`,
                                    `WARNING: You are restoring a newer version backup (${metadata.engineVersion}) to an older database (${test.version}). This might fail.`,
                                    'warning'
                                );
                            }
                        }
                    } catch { /* ignore connection tests during restore init */ }
                }
            }
        } catch (e: unknown) {
            // No guess from the name of the file stands in for a sidecar larger than any backup writes.
            if (isFileTooLarge(e)) throw new DamagedBackupError(`its metadata is larger than the ${e.limit} bytes any backup writes`);
            const message = e instanceof Error ? e.message : String(e);
            logs.split("Warning: The metadata of the backup could not be read.", `Warning: Failed to check sidecar metadata: ${message}`, 'warning');

            // LEGACY-FORMAT(read): Guessing from the extension only helps an older backup whose metadata
            // could not be read.
            // Fallback: Extension based detection
            if (file.endsWith('.enc')) {
                log("Fallback: Detected encryption via .enc extension", 'warning');
                throw new Error("Encrypted file detected but metadata missing. Cannot decrypt without IV/AuthTag.");
            }
            if (file.endsWith('.gz')) compressionMeta = 'GZIP';
            if (file.endsWith('.br')) compressionMeta = 'BROTLI';
        }
        // --- END METADATA CHECK ---

        // --- SEEKABLE (v2) ARCHIVE: restore by byte range, never by full download ---
        // The archive is opened remotely; on adapters with ranged reads only the selected
        // entries are transferred. Downloading it here - like the v1 path below does -
        // would move the whole archive to restore a fraction of it. v1 archives and naked
        // dumps fall through unchanged.
        if (seekableArchive) {
            log("Reading directly from the archive - no full download needed.", 'success');
            // The stage is set inside restoreArchiveSnapshot, which knows whether it is
            // restoring databases, files, or both - so a file-only restore no longer shows
            // "Restoring Databases".
            const result = await restoreArchiveSnapshot(input, {
                log,
                updateDetail,
                setStage,
                updateProgress: (percent, detail) => {
                    currentProgress = percent;
                    if (detail !== undefined) currentDetail = detail;
                    void logs.flush();
                },
                record,
                signal,
                ...(logs.sinks ? { sharedLogs: logs.sinks } : {}),
            });

            if (result.status === "Failed") {
                const reason = `no entries could be restored (${result.errors.map(e => e.error).join(', ')})`;
                logs.split(
                    input.shared ? `Restore failed: ${input.shared.databaseName} could not be restored.` : null,
                    `Restore failed: ${reason}`,
                    'error'
                );
                setStage(RESTORE_STAGES.FAILED);
                await logs.finish('Failed');
                notifyFailure(`Restore failed: ${reason}`, "Combined archive");
            } else {
                if (result.status === "Partial") {
                    // "not restored" rather than "failed": the list holds anything missing from
                    // the target, and not all of it went wrong - a symbolic link on a
                    // destination that has no symbolic links is simply not storable there. Why
                    // each entry is missing was said line by line above.
                    log(
                        `Restore completed, but ${result.errors.length} entr(ies) were not restored: `
                        + result.errors.map(e => e.entry).join(', '),
                        'warning'
                    );
                } else {
                    log(`Restore completed successfully.`, 'success');
                }
                setStage(RESTORE_STAGES.COMPLETED);
                await logs.finish(result.status);

                notify({
                    eventType: NOTIFICATION_EVENTS.RESTORE_COMPLETE,
                    data: {
                        sourceName: resolvedSourceName ?? "Combined archive",
                        databaseType: resolvedSourceType,
                        ...backupFacts(input, resolvedStorageName),
                        duration: Date.now() - restoreStartTime,
                        executionId,
                        timestamp: new Date().toISOString(),
                    },
                }).catch(() => {});
            }
            return;
        }
        // --- END SEEKABLE (v2) ARCHIVE ---

        // LEGACY-FORMAT(read): Everything below restores backups written before the seekable archive.
        // Full download, whole-file checksum, decryption, decompression, then adapter.restore(). Once
        // those backups no longer need restoring, a backup without an archive marker can be rejected
        // here instead, and the missing-sidecar guard below becomes that rejection.

        // A shared database is only ever restored out of an archive with an index. The full download
        // below would list every database of the server in the customer's log.
        if (input.shared) throw new Error("This backup can only be restored out of an archive with an index.");

        // Its metadata says whether it is encrypted, the run that wrote it whether it has to be,
        // so a plain backup laid where an encrypted one was is refused before anything is read.
        await assertEncryptionKept(storageConfigId, file, { encrypted: isEncrypted, jobId: metaJobId });

        log(`Downloading backup file: ${file}...`, 'info');
        record.opened(false);
        const downloadStartTime = Date.now();
        const downloadSuccess = await untilAborted(storageAdapter.download(sConf, file, tempFile, (processed, total) => {
            record.readTotal(processed);
            const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
            currentProgress = percent;
            if (total > 0) {
                const elapsed = (Date.now() - downloadStartTime) / 1000;
                const speed = elapsed > 0 ? processed / elapsed : 0;
                updateDetail(`${formatBytes(processed)} / ${formatBytes(total)} (${formatBytes(speed)}/s)`);
            }
        }), signal);

        if (!downloadSuccess) {
            throw new Error("Failed to download file from storage");
        }
        log(`Download complete.`, 'success');

        // --- CHECKSUM VERIFICATION ---
        if (expectedChecksum) {
            log("Verifying backup integrity (SHA-256)...", 'info');
            try {
                const result = await verifyFileChecksum(tempFile, expectedChecksum);
                if (result.valid) {
                    log("Integrity check passed ✓ (SHA-256 match)", 'success');
                } else {
                    log(`CRITICAL: Integrity check FAILED! Expected: ${result.expected}, Got: ${result.actual}`, 'error');
                    throw new Error("Backup file integrity check failed. The file may be corrupted or tampered with.");
                }
            } catch (e: unknown) {
                if (e instanceof Error && e.message.includes('integrity check failed')) {
                    throw e;
                }
                const message = e instanceof Error ? e.message : String(e);
                log(`Warning: Could not verify checksum: ${message}`, 'warning');
            }
        } else {
            log("No checksum in metadata, skipping integrity verification.", 'info');
        }
        // --- END CHECKSUM VERIFICATION ---

        // --- DECRYPTION EXECUTION ---
        if (isEncrypted && encryptionMeta) {
            setStage(RESTORE_STAGES.DECRYPTING);

            const masterKey = await resolveDecryptionKey(
                encryptionMeta,
                tempFile,
                compressionMeta,
                (msg, level) => log(msg, (level ?? 'info') as LogLevel),
                undefined,
                // Never the key of the configuration backup, unless a platform admin restores, see `config-key-lock.ts`.
                wholeFileKeyRefusal(input.caller),
            );

            // The decrypted copy is the size of the download and lies beside it, see `reserveTempSpace`.
            tempSpaces.push(await reserveTempSpace([(await fs.promises.lstat(tempFile)).size], 1));

            try {
                log(`Starting decryption process...`, 'info');

                const iv = Buffer.from(encryptionMeta.iv, 'hex');
                const authTag = Buffer.from(encryptionMeta.authTag, 'hex');

                const decryptStream = createDecryptionStream(masterKey, iv, authTag);

                // Logic to determine output filename (strip .enc)
                let decryptedTempFile = tempFile;
                if (tempFile.endsWith('.enc')) {
                    decryptedTempFile = tempFile.slice(0, -4);
                } else {
                    decryptedTempFile = tempFile + ".dec";
                }

                // The download, never a file a link of it points at, see `downloaded-file.ts`.
                const encFileSize = (await fs.promises.lstat(tempFile)).size;
                const decryptStart = Date.now();
                let decProcessed = 0;
                const decryptTracker = new Transform({
                    transform(chunk, _encoding, callback) {
                        decProcessed += chunk.length;
                        const elapsed = (Date.now() - decryptStart) / 1000;
                        const speed = elapsed > 0 ? Math.round(decProcessed / elapsed) : 0;
                        updateDetail(`${formatBytes(decProcessed)} / ${formatBytes(encFileSize)} – ${formatBytes(speed)}/s`);
                        callback(null, chunk);
                    }
                });

                try {
                    await pipeline(
                        createNoFollowReadStream(tempFile),
                        decryptTracker,
                        decryptStream,
                        createWriteStream(decryptedTempFile, { flags: "wx", mode: PRIVATE_FILE_MODE }),
                        { signal }
                    );
                } catch (e: unknown) {
                    // A failed tag or read leaves no half decrypted file behind.
                    await fs.promises.unlink(decryptedTempFile).catch(() => {});
                    throw e;
                }

                log("Decryption successful.", 'success');

                // Cleanup encrypted file
                await fs.promises.unlink(tempFile);

                // Switch to decrypted file for restore/decompression
                tempFile = decryptedTempFile;

            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : String(e);
                throw new Error(`Decryption failed: ${message}`);
            }
        }
        // --- END DECRYPTION EXECUTION ---

        // --- DECOMPRESSION EXECUTION ---
        if (compressionMeta && compressionMeta !== 'NONE') {
            try {
                log(`Decompressing backup (${compressionMeta})...`, 'info');
                setStage(RESTORE_STAGES.DECOMPRESSING);

                const decompStream = getDecompressionStream(compressionMeta);
                if (decompStream) {
                    let unpackedFile = tempFile;
                    if (tempFile.endsWith('.gz') || tempFile.endsWith('.br')) {
                        unpackedFile = tempFile.slice(0, -3);
                    } else {
                        unpackedFile = tempFile + ".unpacked";
                    }

                    const compFileSize = (await fs.promises.lstat(tempFile)).size;
                    // Promised before a byte is inflated, as much of the bound as the folder has
                    // free, and the inflation stops there, see `reserveTempSpaceUpTo`.
                    const inflateSpace = await reserveTempSpaceUpTo(legacyInflateLimit(compFileSize));
                    tempSpaces.push(inflateSpace);
                    const decompStart = Date.now();
                    let decompProcessed = 0;
                    const decompTracker = new Transform({
                        transform(chunk, _encoding, callback) {
                            decompProcessed += chunk.length;
                            const elapsed = (Date.now() - decompStart) / 1000;
                            const speed = elapsed > 0 ? Math.round(decompProcessed / elapsed) : 0;
                            updateDetail(`${formatBytes(decompProcessed)} / ${formatBytes(compFileSize)} – ${formatBytes(speed)}/s`);
                            callback(null, chunk);
                        }
                    });

                    // The file comes from the destination, and a few MB of Brotli inflate to
                    // terabytes, so the inflation stops at a bound of its compressed size, see
                    // `legacyInflateLimit`. A half written file is removed on any failure.
                    try {
                        await pipeline(
                            createNoFollowReadStream(tempFile),
                            decompTracker,
                            decompStream,
                            byteLimit(inflateSpace.bytes, "the decompressed dump"),
                            createWriteStream(unpackedFile, { flags: "wx", mode: PRIVATE_FILE_MODE }),
                            { signal }
                        );
                    } catch (e: unknown) {
                        await fs.promises.unlink(unpackedFile).catch(() => {});
                        // Stopped at the free space rather than at the bound, so the folder is what ran out.
                        if (inflateSpace.short && e instanceof DamagedBackupError) throw tempSpaceRefusal(legacyInflateLimit(compFileSize));
                        throw e;
                    }

                    log("Decompression successful.", 'success');

                    await fs.promises.unlink(tempFile);
                    tempFile = unpackedFile;
                }
            } catch (e: unknown) {
                if (e instanceof DamagedBackupError || e instanceof ServiceError) throw e;
                const message = e instanceof Error ? e.message : String(e);
                throw new Error(`Decompression failed: ${message}`);
            }
        }
        // --- END DECOMPRESSION EXECUTION ---


        // --- MULTI-DB TAR DETECTION (v1, cosmetic - the actual selective restore logic lives
        // inside each adapter's own restore(), see mysql/restore.ts etc.) ---
        let tarManifest: Awaited<ReturnType<typeof readTarManifest>> = null;
        try {
            if (await isMultiDbTar(tempFile)) {
                tarManifest = await readTarManifest(tempFile);
            }
        } catch (e: unknown) {
            // A manifest larger than any backup writes fails the restore, see `readTarManifest`.
            if (e instanceof DamagedBackupError) throw e;
            const message = e instanceof Error ? e.message : String(e);
            log(`Note: Could not check for Multi-DB TAR format: ${message}`, 'info');
        }

        // A seekable archive also starts with a manifest.json, so it looks like a v1 TAR
        // here. It only ever gets this far when its .meta.json could not be read, and every
        // adapter's restore() would then misread it - MSSQL would even try to restore its
        // entries as .bak files. Stopped before any target database is touched.
        if ((tarManifest as { version?: number } | null)?.version === 2) {
            throw new Error(
                "This backup is a seekable archive, but its .meta.json sidecar could not be read. " +
                "Restoring it needs that file next to the backup. The Recovery Kit can still extract the archive with --extract."
            );
        }

        if (tarManifest) {
            log(`Multi-DB TAR archive detected: ${tarManifest.databases.length} databases`, 'info');
            tarManifest.databases.forEach(db => {
                log(`  - ${db.name} (${db.format}, ${db.size} bytes)`, 'info');
            });
        }
        // --- END MULTI-DB TAR DETECTION ---

        // 4. Restore (v1 archives only, by construction - see above)
        signal.throwIfAborted();
        if (!sourceConfig || !sourceAdapter) {
            throw new Error("Missing targetSourceId");
        }
        // v1 archives and naked dumps are always a database restore.
        setStage(RESTORE_STAGES.RESTORING_DATABASES);
        log(`Starting database restore on ${sourceConfig.name}...`, 'info');

        const dbConf = await resolveAdapterConfig(sourceConfig) as any;
        // Inject adapterId as type for Dialect selection
        dbConf.type = sourceConfig.adapterId;

        // CRITICAL: Detect target server version for version-matched binary selection
        if (sourceAdapter.test) {
            try {
                const testConf = { ...dbConf };
                if (privilegedAuth) {
                    testConf.privilegedAuth = privilegedAuth;
                }

                const testResult = (await runAdapterTest(sourceAdapter, testConf))!;
                if (testResult.success && testResult.version) {
                    dbConf.detectedVersion = testResult.version;
                    record.versions({ target: testResult.version });
                    log(`Target server version: ${testResult.version}`, 'info');
                } else {
                    log('Could not detect target server version, using default binary', 'warning');
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : String(e);
                log(`Version detection failed: ${message}`, 'warning');
            }
        }

        // Override database name if provided
        if (targetDatabaseName) {
            if (sourceConfig.adapterId === 'sqlite' && dbConf.path) {
                dbConf.path = resolveSqliteTargetPath(dbConf.path as string, targetDatabaseName, undefined);
            } else {
                dbConf.originalDatabase = dbConf.database;
                dbConf.targetDatabaseName = targetDatabaseName;
                dbConf.database = targetDatabaseName;
            }
        }

        if (databaseMapping) {
            dbConf.databaseMapping = databaseMapping;

            // For SQLite: getDatabases() returns the filename, so a mapping entry means
            // "restore to a different file name". Translate the selected target name into
            // the adapter path so the restore lands in the right file instead of the original.
            if (sourceConfig.adapterId === 'sqlite' && dbConf.path && Array.isArray(databaseMapping)) {
                type MappingEntry = { originalName: string; targetName: string; selected: boolean };
                const rename = (databaseMapping as MappingEntry[])
                    .find(m => m.selected && m.targetName && m.targetName !== m.originalName);
                if (rename) {
                    dbConf.path = resolveSqliteTargetPath(dbConf.path as string, rename.targetName, rename.originalName);
                    log(`SQLite target path overridden by mapping: ${dbConf.path}`, 'info');
                }
            }
        }

        if (privilegedAuth) {
            dbConf.privilegedAuth = privilegedAuth;
        }

        // Bound to a const because the closure below loses the narrowing that the
        // earlier null check gave `tempFile`.
        const restoreFile = tempFile;
        if (!restoreFile) throw new Error("Restore source file was not staged");

        const restoreResult = await withHost(sourceAdapter, dbConf, (restoreHost) => endedByAbort(sourceAdapter.restore(dbConf, restoreFile, withHostSignal(restoreHost, signal), (msg, level?: LogLevel, type?: LogType, details?: string) => {
            let finalLevel: LogLevel = level || 'info';

            if (!level) {
                const lower = msg.toLowerCase();
                const hasActualError = (lower.includes('error') && !lower.includes('0 error')) ||
                    (lower.includes('fail') && !lower.match(/0\s+(document|failure|failed)/));
                if (hasActualError || lower.includes('fatal')) finalLevel = 'error';
                else if (lower.includes('warn')) finalLevel = 'warning';
            }

            log(msg, finalLevel, type, details);
        }, (p, detail) => {
            currentProgress = p;
            currentDetail = detail || null;
            void logs.flush();
        }), signal));

        if (!restoreResult.success) {
            if (restoreResult.error) {
                log(restoreResult.error, 'error');
            }

            log(`Restore adapter reported failure. Check logs above.`, 'error');
            setStage(RESTORE_STAGES.FAILED);
            await logs.finish('Failed');
            notifyFailure(restoreResult.error || "The restore adapter reported a failure.");
        } else {
            log(`Restore completed successfully.`, 'success');
            setStage(RESTORE_STAGES.COMPLETED);
            await logs.finish('Success');

            // System notification (fire-and-forget)
            notify({
                eventType: NOTIFICATION_EVENTS.RESTORE_COMPLETE,
                data: {
                    sourceName: resolvedSourceName ?? targetSourceId,
                    databaseType: resolvedSourceType,
                    ...backupFacts(input, resolvedStorageName),
                    duration: Date.now() - restoreStartTime,
                    executionId,
                    timestamp: new Date().toISOString(),
                },
            }).catch(() => {});
        }

    } catch (error: unknown) {
        if (abortController.signal.aborted) {
            svcLog.info("Restore cancelled by user", { executionId });
            setStage(RESTORE_STAGES.CANCELLED);
            log("Restore was cancelled by user", 'warning');
            await logs.finish('Cancelled');
        } else {
            // The whole error stays in the log of the service and the provider's run. A customer's
            // run gets a line that names nothing of the server, since the error can name its
            // archive or another one.
            svcLog.error("Restore service error", { executionId }, wrapError(error));
            setStage(RESTORE_STAGES.FAILED);
            logs.split(
                input.shared ? `Fatal Error: ${sharedFailure(input.shared.databaseName)}` : null,
                `Fatal Error: ${getErrorMessage(error)}`,
                'error'
            );
            await logs.finish('Failed');
            notifyFailure(getErrorMessage(error));
        }
    } finally {
        if (tempFile) {
            await fs.promises.unlink(tempFile).catch(() => {});
        }
        for (const space of tempSpaces) space.release();
        await logs.flush(true);
        logs.dispose();
        unregisterExecution(executionId);
        if (providerRun) unregisterExecution(providerRun.id);
        // Trigger queue so any backup jobs pending during this restore can start.
        processQueue().catch((e) => svcLog.error("Post-restore queue trigger failed", {}, wrapError(e)));
    }
}
