import { RunnerContext, type UploadState } from "../types";
import path from "path";
import { describeBackupFromMetadata } from "@/services/storage/backup-file-fields";
import fs from "fs/promises";
import prisma from "@/lib/prisma";
import { createReadStream, createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import { BackupMetadata } from "@/lib/core/interfaces";
import { getProfileMasterKey } from "@/services/backup/encryption-service";
import { createEncryptionStream } from "@/lib/crypto/stream";
import { getCompressionStream, getCompressionExtension, CompressionType } from "@/lib/crypto/compression";
import { ProgressMonitorStream } from "@/lib/streams/progress-monitor";
import { formatBytes } from "@/lib/utils";
import { calculateFileChecksums } from "@/lib/crypto/checksum";
import { PIPELINE_STAGES } from "@/lib/core/logs";
import { INDEX_SIDECAR_SUFFIX } from "@/lib/archive/format";
import { chainSegment } from "@/lib/templates/naming-template-engine";
import { withStorageSession } from "./upload-helpers";
import { verificationService } from "@/services/storage/verification-service";
import { AIR_GAP_SKIP } from "@/lib/core/air-gap";
import { isUnsafeJobFolderName } from "@/lib/core/job-folder";
import { jobFolderRefusal } from "./job-folder-check";
import { isConnected, reportSkippedAirGaps } from "./air-gap";
import { providedConnection } from "@/services/sharing/provided";

export async function stepUpload(ctx: RunnerContext) {
    if (!ctx.job || ctx.destinations.length === 0 || !ctx.tempFile) throw new Error("Context not ready for upload");

    const job = ctx.job;
    // A seekable archive applies BOTH compression and encryption per entry inside the archive
    // itself (see combined-dump.ts / createArchive), so neither whole-file pass runs here.
    //
    // For compression that would merely waste CPU re-compressing compressed bytes. For
    // encryption it would be actively destructive: a whole-file AES-GCM stream makes the
    // archive unseekable, and an unseekable archive cannot serve a single file or database
    // without a full download and a full decrypt - which is the entire point of the format.
    //
    // Keyed on the archive marker rather than on `combined`, which only a backup with
    // directory sources records.
    const isSeekableArchive = ctx.metadata?.archive?.formatVersion === 2;
    const compression = isSeekableArchive ? ("NONE" as CompressionType) : ((job as any).compression as CompressionType);

    // Determine Action Label for UI
    const actions: string[] = [];
    if (compression && compression !== 'NONE') actions.push("Compressing");
    if (job.encryptionProfileId && !isSeekableArchive) actions.push("Encrypting");
    const processingLabel = actions.length > 0 ? actions.join(" & ") : "Processing";

    if (actions.length > 0) {
        ctx.setStage(PIPELINE_STAGES.PROCESSING);
    } else {
        ctx.setStage(PIPELINE_STAGES.UPLOADING);
    }

    // --- PIPELINE CONSTRUCTION (once, shared across all destinations) ---
    let currentFile = ctx.tempFile;
    const transformStreams: any[] = [];

    const sourceStat = await fs.stat(ctx.tempFile);
    const sourceSize = sourceStat.size;
    const progressMonitor = new ProgressMonitorStream(sourceSize, (processed, total, percent, speed) => {
        ctx.updateDetail(`${processingLabel} (${formatBytes(processed)} / ${formatBytes(total)}) – ${formatBytes(speed)}/s`);
        ctx.updateStageProgress(percent);
    });

    // LEGACY-FORMAT(write): The whole-file compression and encryption below only ran for the older
    // backup formats. Every job now produces a seekable archive, which isSeekableArchive exempts, so
    // this is unreachable. Remove it along with the compression, encryption and multiDb fields it
    // writes into the metadata sidecar.
    // 1. Compression Step
    let compressionMeta: CompressionType | undefined = undefined;
    if (compression && compression !== 'NONE') {
        const compStream = getCompressionStream(compression);
        if (compStream) {
            ctx.log(`Compression enabled: ${compression}`);
            transformStreams.push(compStream);
            currentFile += getCompressionExtension(compression);
            compressionMeta = compression;
        }
    }

    // 2. Encryption Step
    let encryptionMeta: BackupMetadata['encryption'] = undefined;
    let getAuthTagCallback: (() => Buffer) | null = null;

    if (job.encryptionProfileId && !isSeekableArchive) {
        try {
            ctx.log(`Encryption enabled. Profile ID: ${job.encryptionProfileId}`);

            const masterKey = await getProfileMasterKey(job.encryptionProfileId);
            const { stream: encryptStream, getAuthTag, iv } = createEncryptionStream(masterKey);

            transformStreams.push(encryptStream);
            currentFile += ".enc";

            getAuthTagCallback = getAuthTag;

            encryptionMeta = {
                enabled: true,
                profileId: job.encryptionProfileId,
                algorithm: 'aes-256-gcm',
                iv: iv.toString('hex'),
                authTag: ''
            };

        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`Encryption setup failed: ${message}`);
        }
    }

    // EXECUTE PIPELINE
    if (transformStreams.length > 0) {
        ctx.log(`Processing pipeline -> ${path.basename(currentFile)}`);
        transformStreams.unshift(progressMonitor);

        try {
            const inputFile = ctx.tempFile;

            await pipeline([
                createReadStream(inputFile),
                ...transformStreams,
                createWriteStream(currentFile)
            ]);

            await fs.unlink(inputFile);
            ctx.tempFile = currentFile;

            const finalStat = await fs.stat(currentFile);
            ctx.dumpSize = finalStat.size;
            ctx.log(`Pipeline complete. Final size: ${formatBytes(ctx.dumpSize)}`);

            if (encryptionMeta && getAuthTagCallback) {
                encryptionMeta.authTag = getAuthTagCallback().toString('hex');
                ctx.log("Encryption successful (AuthTag generated).");
            }
        } catch (e: unknown) {
            const message = e instanceof Error ? e.message : String(e);
            throw new Error(`Pipeline processing failed: ${message}`);
        }
    }

    // --- CHECKSUMS ---
    // The archive writer took them while it wrote the file. Only a file the pipeline above
    // rewrote, or one written without them, is read once more for them.
    const written = transformStreams.length === 0 ? ctx.archiveChecksums : undefined;
    ctx.log(written ? "Checksums taken while the archive was written" : "Calculating checksums...");
    const { sha256: checksum, md5: checksumMd5 } = written ?? await calculateFileChecksums(ctx.tempFile);
    ctx.log(`SHA-256: ${checksum}`);
    ctx.log(`MD5:     ${checksumMd5}`);

    // --- PRIVACY SETTING: include actor in metadata? ---
    const privacySetting = await prisma.systemSetting.findUnique({ where: { key: "privacy.includeActorInMetadata" } });
    const includeActor = privacySetting ? privacySetting.value === 'true' : true;

    const triggerInfo = ctx.triggerInfo;
    const trigger: BackupMetadata['trigger'] = triggerInfo
        ? {
            type: triggerInfo.type as NonNullable<BackupMetadata['trigger']>['type'],
            ...(includeActor && triggerInfo.label ? { actor: triggerInfo.label } : {}),
          }
        : undefined;

    // --- METADATA SIDECAR (created once, uploaded to each destination) ---
    const metadata: BackupMetadata = {
        version: 1,
        jobId: job.id,
        jobName: job.name,
        sourceName: job.source?.name ?? (ctx.sources.length > 0 ? `${ctx.sources.length} directory source(s)` : 'Unknown'),
        sourceType: job.source?.adapterId ?? 'directory-only',
        sourceId: job.source?.id ?? '',
        databases: {
            count: typeof ctx.metadata?.count === 'number' ? ctx.metadata.count : 0,
            names: Array.isArray(ctx.metadata?.names) ? ctx.metadata.names : undefined
        },
        engineVersion: ctx.metadata?.engineVersion,
        engineEdition: ctx.metadata?.engineEdition,
        timestamp: new Date().toISOString(),
        // When the run started to dump its databases, which `timestamp` comes long after.
        ...(typeof ctx.metadata?.dumpsStartedAt === 'string' ? { dumpsStartedAt: ctx.metadata.dumpsStartedAt } : {}),
        originalFileName: path.basename(ctx.tempFile),
        compression: compressionMeta,
        encryption: encryptionMeta,
        checksum,
        checksumMd5,
        multiDb: ctx.metadata?.multiDb,
        combined: ctx.metadata?.combined,
        archive: ctx.metadata?.archive,
        // Every backup carries a type. Only jobs with directory sources can produce an
        // incremental, so everything else is a full by construction.
        backupType: ctx.chain?.type ?? 'full',
        ...(ctx.chain && job.backupMode === "INCREMENTAL"
            ? {
                chain: {
                    id: ctx.chain.chainId,
                    type: ctx.chain.type,
                    ...(ctx.chain.baseArchive ? { base: ctx.chain.baseArchive } : {}),
                    index: ctx.chain.index,
                },
                // The complete snapshot size, so the Backups page can show what a
                // snapshot actually contains rather than only what this archive stores.
                logicalSize: ctx.metadata?.logicalSize,
            }
            : {}),
        trigger,
        locked: ctx.lock === true,
        // A backup of some databases alone, which retention judges apart from the whole backups.
        ...(ctx.onlyDatabases ? { onlyDatabases: ctx.onlyDatabases } : {}),
    };

    const metaPath = ctx.tempFile + ".meta.json";
    await fs.writeFile(metaPath, JSON.stringify(metadata, null, 2));

    // --- SEQUENTIAL UPLOAD TO ALL DESTINATIONS ---
    // Incremental jobs group a chain into its own directory and prefix the archive with
    // its type. Both are visible in any file browser without knowing the format: copying
    // "a backup" means copying the folder, and `ls` shows at a glance which archive is the
    // full. Full-mode jobs keep the flat layout they have always had.
    // The chain position is part of the filename, not decoration: members are addressed by
    // name from each other's index, and the naming template is user-defined - one with
    // day granularity plus two runs a day would otherwise have the second archive
    // overwrite the first, silently gutting every snapshot that references it. The
    // zero-padded position also makes `ls` show a chain in order.
    //
    // A template can place it itself via the {chain} token; then it is already in the name
    // and prefixing again would duplicate it. Without the token the position is prepended, so
    // the uniqueness guarantee never depends on how the template happens to be written.
    const inChain = Boolean(ctx.chain && ctx.chain.type !== undefined && ctx.job!.backupMode === "INCREMENTAL");
    const chainPrefix = inChain && !ctx.chainInFileName
        ? `${chainSegment(ctx.chain!.type, ctx.chain!.index)}-`
        : "";
    const remotePath = inChain
        ? `${job.name}/${ctx.chain!.chainDir}/${chainPrefix}${path.basename(ctx.tempFile)}`
        : `${job.name}/${path.basename(ctx.tempFile)}`;
    const totalDests = ctx.destinations.length;

    // The folder of the chain comes from the path of the previous run, so it is checked like the
    // folder of the job: it stays below that folder and reaches none of the own data of DBackup.
    if (inChain) {
        const chainFolder = `${job.name}/${ctx.chain!.chainDir}`;
        const unsafe = isUnsafeJobFolderName(ctx.chain!.chainDir) || ctx.chain!.chainDir.includes("/") || ctx.chain!.chainDir.includes("\\");
        for (const dest of ctx.destinations) {
            if (dest.refusal) continue;
            const refusal = unsafe
                ? `The folder of the chain ${ctx.chain!.chainDir} leaves the folder of the job`
                : await jobFolderRefusal(dest.adapterId, dest.config as Record<string, unknown>, dest.configId, chainFolder, dest.customer);
            if (refusal) dest.refusal = refusal;
        }
    }

    ctx.setStage(PIPELINE_STAGES.UPLOADING);

    // Where the upload stands at each destination, for the page of the run while it is live.
    const uploads: UploadState[] = ctx.destinations.map((d) => ({
        configId: d.configId, name: d.configName, adapterId: d.adapterId, state: "waiting",
        bytes: null, total: ctx.dumpSize ?? null, error: null, startedAt: null, endedAt: null,
    }));
    const reportUpload = (index: number, patch: Partial<UploadState>) => {
        uploads[index] = { ...uploads[index], ...patch };
        ctx.setUploads?.(uploads.map((upload) => ({ ...upload })));
    };
    if (uploads.length > 0) ctx.setUploads?.(uploads.map((upload) => ({ ...upload })));

    for (let i = 0; i < totalDests; i++) {
        const dest = ctx.destinations[i];
        const destLabel = `[${dest.configName}]`;
        // A share that ended while the dump ran writes nothing more into the folder of the tenant, and
        // one switched to encrypted backups only takes nothing of a job without a key.
        if (!dest.refusal && dest.customer) {
            const provided = await providedConnection(dest.configId, dest.customer);
            if (!provided) dest.refusal = `${dest.configName} is no longer shared with this tenant`;
            else if (provided.encryptedOnly && !job.encryptionProfileId) dest.refusal = `${dest.configName} takes only encrypted backups. Pick a key under Encryption`;
        }
        if (dest.refusal) {
            dest.uploadResult = { success: false, error: dest.refusal };
            reportUpload(i, { state: "failed", error: dest.refusal, endedAt: new Date().toISOString() });
            ctx.log(`${destLabel} ${dest.refusal}`, "error");
            continue;
        }
        // An air-gapped destination that is not connected is left out, which is no failure.
        if (dest.airGapped && !(await isConnected(dest))) {
            dest.uploadResult = { success: false, skipped: true, error: AIR_GAP_SKIP };
            reportUpload(i, { state: "skipped", error: AIR_GAP_SKIP, endedAt: new Date().toISOString() });
            ctx.log(`${destLabel} ${AIR_GAP_SKIP}, skipped`);
            continue;
        }
        const uploadStart = Date.now();
        reportUpload(i, { state: "uploading", bytes: 0, startedAt: new Date(uploadStart).toISOString() });
        const destProgress = (percent: number) => {
            // Distribute progress across destinations
            const basePercent = (i / totalDests) * 100;
            const slicePercent = (percent / totalDests);
            const combinedPercent = Math.round(basePercent + slicePercent);
            if (ctx.dumpSize && ctx.dumpSize > 0) {
                const uploadedBytes = Math.round((percent / 100) * ctx.dumpSize);
                reportUpload(i, { bytes: uploadedBytes });
                const elapsed = (Date.now() - uploadStart) / 1000;
                const speed = elapsed > 0 ? Math.round(uploadedBytes / elapsed) : 0;
                ctx.updateDetail(`${dest.configName} - ${formatBytes(uploadedBytes)} / ${formatBytes(ctx.dumpSize)} – ${formatBytes(speed)}/s`);
            } else {
                ctx.updateDetail(`${dest.configName} (${percent}%)`);
            }
            ctx.updateStageProgress(combinedPercent);
        };

        ctx.log(`${destLabel} Starting upload...`);

        const sessionLog: (msg: string, level?: any, type?: any, details?: any) => void =
            (msg, level, type, details) => ctx.log(`${destLabel} ${msg}`, level, type, details);

        try {
            await withStorageSession(dest.adapter, dest.config, sessionLog, async (session) => {
                // Upload metadata sidecar
                ctx.log(`${destLabel} Uploading metadata sidecar...`);
                await session.upload(
                    metaPath,
                    remotePath + ".meta.json",
                    undefined,
                    sessionLog
                );

                // Upload the archive index sidecar, when the dump produced one. Browsing and
                // file-level restore read this instead of the archive, so it has to reach
                // every destination the archive itself reaches.
                if (ctx.indexFile) {
                    ctx.log(`${destLabel} Uploading archive index sidecar...`);
                    await session.upload(
                        ctx.indexFile,
                        remotePath + INDEX_SIDECAR_SUFFIX,
                        undefined,
                        sessionLog
                    );
                }

                // Upload main backup file (pass checksums so adapters can store them natively)
                const uploadSuccess = await session.upload(
                    ctx.tempFile!,
                    remotePath,
                    destProgress,
                    sessionLog,
                    { checksumSha256: checksum, checksumMd5 }
                );

                if (!uploadSuccess) {
                    // A transfer whose connection was dropped on cancel is a cancelled run,
                    // not a destination that refused the file.
                    ctx.abortSignal?.throwIfAborted();
                    throw new Error("Adapter returned false");
                }
            }, ctx.abortSignal);

            dest.uploadResult = { success: true, path: remotePath };
            reportUpload(i, { state: "done", bytes: ctx.dumpSize ?? null, endedAt: new Date().toISOString() });
            ctx.log(`${destLabel} Upload complete: ${remotePath}`);
            // Awaited rather than fired and forgotten: the previous form left the dynamic
            // import's own rejection unhandled (the .catch() only covered the inner call),
            // and let the cache update outlive the run that produced it. Everything the cache
            // needs stays inside the try, so no part of it can fail a completed upload.
            try {
                const { storageService } = await import("@/services/storage/storage-service");
                // Derived by the explorer's own mapper rather than assembled here. The two
                // copies had already drifted once: a seekable (v2) archive records compression
                // and encryption per entry under `archive.*`, which this side did not read, so
                // every file backup was cached as plain and unencrypted - and stayed so,
                // because reconciliation only enriches files it has not seen before.
                const richEntry = {
                    name: path.basename(remotePath),
                    path: remotePath,
                    size: ctx.dumpSize ?? 0,
                    lastModified: new Date(),
                    ...describeBackupFromMetadata(path.basename(remotePath), metadata),
                    // Only a chain member has a snapshot larger than its own file. Anywhere else
                    // the plaintext size would read as content carried in from other backups.
                    ...(inChain && typeof ctx.metadata?.logicalSize === 'number' ? { logicalSize: ctx.metadata.logicalSize } : {}),
                };
                await storageService.appendStorageListCacheEntry(dest.configId, richEntry);
            } catch (e: unknown) {
                // A stale listing cache is cosmetic - it must never fail a successful upload.
                ctx.log(`${destLabel} Could not update the storage listing cache: ${e instanceof Error ? e.message : String(e)}`, 'warning');
            }

        } catch (e: unknown) {
            // A cancelled run is not a destination that rejected the backup. Swallowed here it
            // would be recorded as a failed upload, the loop would carry on to the next
            // destination, and the run would end as Partial instead of Cancelled.
            ctx.abortSignal?.throwIfAborted();

            const message = e instanceof Error ? e.message : String(e);
            dest.uploadResult = { success: false, error: message };
            reportUpload(i, { state: "failed", error: message, endedAt: new Date().toISOString() });
            ctx.log(`${destLabel} Upload FAILED: ${message}`, 'error');
        }
    }

    // Cleanup temp metadata file
    await fs.unlink(metaPath).catch(() => {});

    // --- EVALUATE RESULTS (before verification so summary appears in Uploading stage) ---
    const successCount = ctx.destinations.filter(d => d.uploadResult?.success).length;
    const skipped = ctx.destinations.filter(d => d.uploadResult?.skipped);
    const failCount = ctx.destinations.filter(d => d.uploadResult && !d.uploadResult.success && !d.uploadResult.skipped).length;

    const firstSuccess = ctx.destinations.find(d => d.uploadResult?.success);
    if (firstSuccess) {
        ctx.finalRemotePath = firstSuccess.uploadResult!.path;
    }

    // A backup that reached no destination at all is lost, whether they failed or were away.
    if (successCount === 0) {
        throw new Error(skipped.length === 0
            ? `All ${failCount} destination upload(s) failed`
            : failCount === 0
                ? "No destination took the backup, every one is air-gapped and not connected"
                : `No destination took the backup, ${failCount} failed and ${skipped.length} air-gapped not connected`);
    }

    const away = skipped.length > 0 ? `, ${skipped.length} air-gapped not connected` : "";
    if (failCount > 0) {
        ctx.status = "Partial";
        ctx.log(`Upload summary: ${successCount}/${totalDests} successful, ${failCount} failed${away}`, 'warning');
    } else if (skipped.length > 0) {
        ctx.log(`Upload summary: ${successCount}/${totalDests} successful${away}`);
    } else {
        ctx.log(`Upload summary: All ${successCount} destination(s) successful`);
    }
    await reportSkippedAirGaps(ctx, skipped);

    // --- POST-UPLOAD VERIFICATION ---
    const postVerifySetting = await prisma.systemSetting.findUnique({ where: { key: "backup.postUploadVerify" } });
    const postVerifyEnabled = postVerifySetting?.value === 'true';

    // Always verify local destinations (native, no bandwidth cost); verify remote only if setting enabled
    const destinationsToVerify = ctx.destinations.filter(d =>
        d.uploadResult?.success && (d.adapterId === "local-filesystem" || postVerifyEnabled)
    );

    if (destinationsToVerify.length > 0) {
        ctx.setStage(PIPELINE_STAGES.VERIFYING);

        for (const dest of destinationsToVerify) {
            const destLabel = `[${dest.configName}]`;
            try {
                ctx.log(`${destLabel} Verifying upload integrity...`);
                const verifyResult = await verificationService.verifyFile(dest.configId, remotePath, 'post-upload', { size: ctx.dumpSize });
                if (verifyResult.status === 'passed') {
                    ctx.log(`${destLabel} Integrity check passed`, 'success');
                } else if (verifyResult.status === 'failed') {
                    ctx.log(`${destLabel} WARNING: Integrity check FAILED. Expected: ${verifyResult.expectedChecksum}, Got: ${verifyResult.actualChecksum}`, 'warning');
                } else {
                    ctx.log(`${destLabel} Integrity verification skipped: ${verifyResult.status}`, 'info');
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : String(e);
                ctx.log(`${destLabel} Integrity verification error: ${message}`, 'warning');
            }
        }
    }

}
