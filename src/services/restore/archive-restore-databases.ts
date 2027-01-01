/**
 * The database half of a seekable archive restore.
 *
 * Each selected dump is pulled by byte range into a temp file, checked against its recorded
 * checksum, handed to the adapter's restoreOne() and removed before the next one starts. Peak
 * disk usage is therefore the largest single dump, not the sum of them.
 */

import fs from "fs/promises";
import { createWriteStream } from "fs";
import crypto from "crypto";
import { pipeline } from "stream/promises";
import prisma from "@/lib/prisma";
import { registry } from "@/lib/core/registry";
import { endedByAbort } from "@/lib/concurrency";
import { createHost, resolveTransport } from "@/lib/transport";
import { withHostSignal } from "@/lib/transport/abortable-host";
import { DatabaseAdapter } from "@/lib/core/interfaces";
import { resolveAdapterConfig } from "@/lib/adapters/config-resolver";
import { getTargetDatabaseName } from "@/lib/adapters/database/common/tar-utils";
import { openArchiveEntry } from "@/lib/archive/reader";
import { hashingStream } from "@/lib/archive/hashing";
import { EXTENSION_BY_FORMAT } from "@/lib/archive/format";
import { entryKey } from "@/lib/archive/types";
import { privateTempPath, PRIVATE_FILE_MODE } from "@/lib/private-temp-dir";
import type { openArchiveForRestore } from "./file-restore";
import type { ArchiveRestoreCallbacks } from "./archive-restore";
import { sharedLogScrubber, type RunLog } from "./shared-restore-log";
import { assertTargetsConfirmed } from "./customer-databases";
import { addRestoredFile } from "./added-files";
import { readyFileTarget, type ReadyFile } from "./file-target-plan";
import { shownTarget } from "./file-targets";
import type { RestoreInput } from "./types";
import { findDestination } from "@/services/sharing/destination-access";
import { listedDatabases } from "@/services/tenant/shared-servers";
import { customerRestoreRefusal } from "@/services/tenant/customer-restores";
import { runAsSystem } from "@/lib/tenant/context";
import { reserveTempSpace } from "./temp-space";

export type DatabaseMapping = { originalName: string; targetName: string; selected: boolean }[];

/**
 * Which database a dump is restored into.
 *
 * The mapping from the restore page wins. Without one, a plain `targetDatabaseName` still
 * applies when exactly one database is being restored, which is how an API caller has
 * always renamed a single-database restore. With several databases selected it cannot
 * say which one it means, so it is ignored and every dump keeps its own name.
 */
export function resolveDatabaseTarget(
    dbName: string,
    dbMapping: DatabaseMapping | undefined,
    targetDatabaseName: string | undefined,
    selectedCount: number
): string {
    if (dbMapping && dbMapping.length > 0) return getTargetDatabaseName(dbName, dbMapping);
    if (targetDatabaseName && selectedCount === 1) return targetDatabaseName;
    return dbName;
}

/**
 * The scrubber of a customer's run, from the connection of the server, the archive, its
 * destination and the databases of both, which are what the adapter and the archive can name.
 */
async function sharedScrubber(
    input: RestoreInput,
    archive: Awaited<ReturnType<typeof openArchiveForRestore>>,
    connection: Record<string, unknown>,
    names: string[]
) {
    const destination = await findDestination(input.storageConfigId, input.shared?.copyTenantId).then((found) => found.row).catch(() => null);
    // The databases the server listed last, which its tools name in an error as readily as those of the backup.
    const listed = input.targetSourceId
        ? await runAsSystem(() => listedDatabases(input.targetSourceId!)).catch(() => [])
        : [];
    return sharedLogScrubber({
        keep: [...(input.shared ? [input.shared.databaseName] : []), ...names],
        archive: input.file,
        destination: destination?.name,
        connection,
        otherDatabases: [...archive.index.databases.map((database) => database.name), ...listed.map((database) => database.name)],
    });
}

/** The log of a customer's restore: the scrubbed line for their run, the whole one for the provider's. */
function sharedLog(customer: RunLog, provider: RunLog | undefined): RunLog {
    if (!provider) return customer;
    return (message, level, type, details) => {
        provider(message, level, type, details);
        customer(message, level, type, details);
    };
}

/**
 * Restores the selected database entries of an opened archive.
 *
 * Database entries always live in the snapshot's own archive (incrementals never carry them
 * forward), so no chain sibling is ever opened here. Failures are collected per database, so
 * one broken dump does not stop the others.
 */
export async function restoreDatabases(
    input: RestoreInput,
    archive: Awaited<ReturnType<typeof openArchiveForRestore>>,
    selectedDbNames: string[],
    dbMapping: DatabaseMapping | undefined,
    restoredDatabases: string[],
    errors: { entry: string; error: string }[],
    callbacks: ArchiveRestoreCallbacks
): Promise<void> {
    if (!input.targetSourceId) {
        throw new Error("Missing targetSourceId: this archive contains database(s) to restore");
    }
    const sourceConfig = await prisma.adapterConfig.findUnique({ where: { id: input.targetSourceId } });
    if (!sourceConfig || sourceConfig.type !== "database") {
        throw new Error("Target source not found");
    }
    const sourceAdapter = registry.get(sourceConfig.adapterId) as DatabaseAdapter | undefined;
    if (!sourceAdapter) {
        throw new Error("Source impl missing");
    }
    if (!sourceAdapter.restoreOne) {
        throw new Error(`Database adapter '${sourceConfig.adapterId}' cannot restore from this backup format`);
    }
    // Checked again here, before anything is staged or dropped, for every way a customer's restore
    // reaches this point. The service refused it already when it named the target.
    const refusal = input.shared ? customerRestoreRefusal(sourceConfig.adapterId) : null;
    if (refusal) throw new Error(refusal);

    const dbConf = await resolveAdapterConfig(sourceConfig) as Record<string, unknown>;
    dbConf.type = sourceConfig.adapterId;
    if (input.privilegedAuth) dbConf.privilegedAuth = input.privilegedAuth;
    // A customer's restore of a shared database writes content the customer controls with the
    // provider's login, so the adapter restores it as the owner of the database where it can, or
    // refuses it where the login could do more than that owner.
    if (input.shared) dbConf.sharedRestore = true;

    // A file the service checked before the start goes by that, anything else by its name.
    const targetFor = (dbName: string) => {
        const checked = input.fileTargets?.get(dbName);
        return checked ? shownTarget(checked) : resolveDatabaseTarget(dbName, dbMapping, input.targetDatabaseName, selectedDbNames.length);
    };

    // The run of a customer lands in their History, so every line of it, the adapter's included,
    // names their database and nothing else of the server or the backup. The provider's run reads
    // each line in full.
    const scrubber = input.shared ? await sharedScrubber(input, archive, dbConf, [...selectedDbNames, ...selectedDbNames.map(targetFor)]) : null;
    const log = scrubber ? sharedLog(scrubber.wrap(callbacks.sharedLogs?.customer ?? callbacks.log), callbacks.sharedLogs?.provider) : callbacks.log;
    const reason = (message: string) => (scrubber ? scrubber.text(message) : message);
    const updateProgress = (percent: number, detail?: string) =>
        (detail === undefined ? callbacks.updateProgress?.(percent) : callbacks.updateProgress?.(percent, reason(detail)));

    const { record, signal } = callbacks;
    const hasMapping = !!dbMapping && dbMapping.length > 0;
    if (!hasMapping && input.targetDatabaseName && selectedDbNames.length > 1) {
        log(
            `Target database name '${input.targetDatabaseName}' ignored: ${selectedDbNames.length} databases are being restored, so each keeps its own name. Use a database mapping to rename them.`,
            'warning'
        );
    }

    // The names it writes into, checked against the databases of customers the request confirmed,
    // since the check before the run could only read what the backup's metadata lists.
    await assertTargetsConfirmed(input, selectedDbNames.map(targetFor));

    // Each dump is staged whole before its restore and removed after it, one at a time. Checked
    // before the target is touched, since a dump may declare far more than its stored bytes, and
    // promised to this restore until it ends, so restores that run at once never count the same
    // free space twice.
    const space = await reserveTempSpace(selectedDbNames.map((name) => archive.index.databases.find((d) => d.name === name)?.s ?? 0), 1);

    // One transport for the whole database portion: the version probe, the
    // prepare step and every restoreOne share a single connection.
    let host: ReturnType<typeof createHost>;
    // The same connection without the signal, for what cleans up after a cancel.
    let plainHost: ReturnType<typeof createHost>;
    try {
        // A cancelled restore ends whatever command it runs at that moment.
        plainHost = createHost(resolveTransport(sourceAdapter, dbConf));
        host = withHostSignal(plainHost, signal);
    } catch (error) {
        space.release();
        throw error;
    }
    try {
        if (sourceAdapter.test) {
            try {
                const testResult = await sourceAdapter.test(dbConf, host) as { success: boolean; version?: string };
                if (testResult.success && testResult.version) {
                    dbConf.detectedVersion = testResult.version;
                    record?.versions({ target: testResult.version });
                    log(`Target server version: ${testResult.version}`, 'info');
                }
            } catch { /* ignore - cosmetic binary-selection hint only */ }
        }

        const targetNames = selectedDbNames.map(targetFor);
        record?.planDatabases(selectedDbNames.map((name) => ({ name, target: targetFor(name), bytes: archive.index.databases.find((d) => d.name === name)?.s ?? null })));
        if (sourceAdapter.prepareRestore) {
            log(`Preparing target database(s): ${targetNames.join(', ')}...`, 'info');
            try {
                await sourceAdapter.prepareRestore(dbConf, targetNames, host);
            } catch (e: unknown) {
                signal?.throwIfAborted();
                const message = e instanceof Error ? e.message : String(e);
                // The run of a customer ends on a line that says nothing of the error, so the
                // reason stands here, in their words.
                if (scrubber) log(`Failed to prepare ${targetNames.join(', ')}: ${message}`, 'error');
                for (const name of selectedDbNames) record?.endDatabase(name, false);
                throw new Error(`Failed to prepare target database(s): ${message}`);
            }
        }

        const total = selectedDbNames.length;
        for (const [position, dbName] of selectedDbNames.entries()) {
            signal?.throwIfAborted();
            const dbLine = archive.index.databases.find((d) => d.name === dbName);
            const entry = dbLine ? archive.index.entries.get(entryKey(undefined, dbLine.n)) : undefined;
            if (!dbLine || !entry) {
                errors.push({ entry: `database:${dbName}`, error: "Not found in the archive index" });
                record?.endDatabase(dbName, false);
                log(`Database '${dbName}' is missing from the archive index`, 'error');
                continue;
            }

            const targetName = targetFor(dbName);
            // The extension matters: SqlPackage refuses a BACPAC without one, and a readable
            // name makes a leftover temp file identifiable. In the private folder, since the
            // dump is the data of the database, decrypted.
            const dumpPath = await privateTempPath(
                `restore-db-${process.pid}-${crypto.randomUUID()}.${EXTENSION_BY_FORMAT[dbLine.format] ?? "dump"}`
            );

            // From here on a cancel leaves the target as far as the restore got.
            let writing = false;
            let file: ReadyFile | null = null;
            try {
                record?.startDatabase(dbName);
                log(`Fetching dump for '${dbName}' (${archive.ranged ? "ranged read" : "from downloaded archive"})...`, 'info');
                let digest: string | undefined;
                await pipeline(
                    await openArchiveEntry(archive.source, archive.manifest, entry, archive.masterKey, dbLine.s),
                    hashingStream((d) => { digest = d; }),
                    createWriteStream(dumpPath, { flags: "wx", mode: PRIVATE_FILE_MODE }),
                    { signal }
                );
                record?.read(entry.size);

                // For an unencrypted archive this is the only integrity check a dump gets, and
                // restoring a damaged one would overwrite a working database with it.
                if (dbLine.h && digest !== dbLine.h) {
                    throw new Error(`Checksum mismatch: expected ${dbLine.h}, got ${digest}`);
                }

                // Checked again right before the write, since staging the dump takes a while and the
                // tenant of the server may give the database away, take it back or move it meanwhile.
                // A file is looked at again as well, with every link there is now.
                file = await readyFileTarget(input, sourceConfig, dbConf, { originalName: dbName, targetName }, host);
                if (!file) await assertTargetsConfirmed(input, [targetName]);
                signal?.throwIfAborted();
                for (const folder of file?.target.newFolders ?? []) log(`Created the folder ${folder}`, 'info');
                log(`Restoring database: ${dbName} → ${targetName}`, 'info');
                writing = true;
                await endedByAbort(sourceAdapter.restoreOne(
                    file?.config ?? dbConf,
                    dumpPath,
                    file?.targetName ?? targetName,
                    host,
                    (msg, level, type, details) => log(msg, level, type, details),
                    (percent, detail) => {
                        // Each database gets an equal slice of the bar, so a multi-database
                        // restore moves forward instead of restarting at 0 for every dump.
                        const overall = Math.round(((position + Math.min(100, Math.max(0, percent)) / 100) / total) * 100);
                        record?.databaseProgress(dbName, percent, detail ? reason(detail) : null);
                        updateProgress(overall, `${dbName}: ${detail ?? `${Math.round(percent)}%`}`);
                    },
                    dbName
                ), signal);
                restoredDatabases.push(targetName);
                record?.endDatabase(dbName, true);
                log(`Database restored: ${targetName}`, 'success');
                if (file) await addRestoredFile(input, file.target, log);
            } catch (e: unknown) {
                // A new file and its folders go again, so a failed restore leaves nothing half written.
                await file?.undo?.(plainHost).catch(() => {});
                if (signal?.aborted) {
                    record?.endDatabase(dbName, false);
                    if (writing && !file?.undo) log(`The restore of '${targetName}' was stopped, so the database may be incomplete.`, 'warning');
                    throw signal.reason;
                }
                // The log scrubs the line for a customer's run, the provider's run keeps the error whole.
                const message = e instanceof Error ? e.message : String(e);
                errors.push({ entry: `database:${dbName}`, error: reason(message) });
                record?.endDatabase(dbName, false);
                log(`Failed to restore database '${dbName}': ${message}`, 'error');
            } finally {
                await fs.unlink(dumpPath).catch(() => { });
            }
            updateProgress(Math.round(((position + 1) / total) * 100));
        }
    } finally {
        space.release();
        await host.dispose().catch(() => {});
    }
}
