/**
 * Reading across the archives of an incremental chain.
 *
 * A snapshot's index describes the whole tree, but the bytes may live in several archives.
 * This resolves those archives, which sit next to the snapshot in the same directory, and
 * hands out a byte source plus the crypto parameters for each.
 *
 * The important property is **one archive open at a time**. Adapters without ranged reads
 * fall back to downloading a whole archive to a temp file, so processing work file-by-file
 * would end up holding an entire chain on disk. Grouping the work by archive instead caps
 * peak disk at the snapshot's own archive plus one other.
 */

import path from "path";
import { Readable } from "stream";
import { AdapterConfig, StorageAdapter } from "@/lib/core/interfaces";
import { openStorageArchiveSource, ManagedArchiveSource } from "./storage-source";
import { assertSingleReferences, bundleSlices, openArchiveEntry, groupFilesByEntry, readArchiveManifest } from "./reader";
import { openFileEntry } from "./file-entry";
import { readAll } from "./sources";
import { BUNDLE_READ_LIMIT } from "./limits";
import { assertPlainFileName } from "./dump-names";
import { createConcurrencyGate } from "@/lib/concurrency";
import { ArchiveByteSource, ArchiveIndex, ArchiveManifest, IndexFileLine, isSymlinkLine } from "./types";

export interface OpenedChainArchive {
    source: ArchiveByteSource;
    manifest: ArchiveManifest;
    masterKey?: Buffer;
    /** True when the adapter served ranges rather than downloading the archive. */
    ranged: boolean;
    dispose: () => Promise<void>;
}

export interface ChainReaderOptions {
    adapter: StorageAdapter;
    config: AdapterConfig;
    /** Remote path of the snapshot's own archive. Siblings are resolved next to it. */
    snapshotPath: string;
    /** Resolves the master key for an archive's encryption profile. */
    resolveMasterKey: (profileId: string) => Promise<Buffer>;
    /**
     * Refuses a sibling without encryption. Every archive of a chain is written by the same job,
     * so a plain one beside an encrypted snapshot is a file laid at the destination, which would
     * otherwise be read as part of the backup.
     */
    requireEncryption?: boolean;
}

/**
 * Remote path of a sibling archive in the same chain directory.
 *
 * The name comes from the index of the snapshot, which whoever writes the destination can edit, so
 * only a plain file name is taken: a path would read any file the connection reaches and restore
 * it as part of the backup.
 */
export function siblingArchivePath(snapshotPath: string, archiveName: string): string {
    assertPlainFileName(archiveName, "an archive of the backup chain");
    const dir = path.posix.dirname(snapshotPath.replace(/\\/g, "/"));
    return dir === "." ? archiveName : `${dir}/${archiveName}`;
}

/** Opens one archive of a chain, including its manifest and master key. */
export async function openChainArchive(
    options: ChainReaderOptions,
    archiveName: string | undefined
): Promise<OpenedChainArchive> {
    const remotePath = archiveName
        ? siblingArchivePath(options.snapshotPath, archiveName)
        : options.snapshotPath;

    const managed: ManagedArchiveSource = await openStorageArchiveSource(
        options.adapter,
        options.config,
        remotePath
    );

    try {
        const manifest = await readArchiveManifest(managed.source);
        if (options.requireEncryption && !manifest.encryption) {
            throw new Error("The archive is not encrypted, unlike the backup it belongs to");
        }
        const masterKey = manifest.encryption
            ? await options.resolveMasterKey(manifest.encryption.profileId)
            : undefined;
        return { source: managed.source, manifest, masterKey, ranged: managed.ranged, dispose: managed.dispose };
    } catch (e: unknown) {
        await managed.dispose();
        throw new Error(
            `Could not open '${remotePath}' from the backup chain: ${e instanceof Error ? e.message : String(e)}`
        );
    }
}

/**
 * Groups files by the archive holding their bytes.
 *
 * The snapshot's own archive (key `undefined`) is ordered first so the common case is
 * served before any sibling has to be opened.
 */
export function groupFilesByArchive<T extends { file: IndexFileLine }>(
    files: T[]
): Map<string | undefined, T[]> {
    const grouped = new Map<string | undefined, T[]>();
    for (const item of files) {
        const existing = grouped.get(item.file.a);
        if (existing) existing.push(item);
        else grouped.set(item.file.a, [item]);
    }

    if (!grouped.has(undefined)) return grouped;
    return new Map([[undefined, grouped.get(undefined)!], ...[...grouped].filter(([a]) => a !== undefined)]);
}

/** An opened snapshot with everything needed to read files across its chain. */
export interface OpenedSnapshot {
    source: ArchiveByteSource;
    manifest: ArchiveManifest;
    index: ArchiveIndex;
    masterKey?: Buffer;
    /** Lets sibling archives of the same chain be opened on demand. */
    chain: ChainReaderOptions;
}

/**
 * Iterates selected files of a snapshot, opening each archive of the chain exactly once.
 *
 * This is the single read core shared by every restore flavour - streaming download,
 * write-back to storage, and the full pipeline restore - so the guarantees below hold
 * everywhere instead of being re-implemented per caller:
 *
 * - Work is grouped by archive first and by entry second. The archive grouping is what
 *   caps peak disk usage: an adapter without ranged reads downloads a whole archive to a
 *   temp file, so visiting files in selection order would end up holding the entire chain
 *   at once. Grouped this way, at most the snapshot's own archive plus one sibling is open.
 * - Within an archive, bundled entries are read once into memory (the writer caps them at
 *   a few MB) and sliced, while standalone entries stream, so a multi-gigabyte file never
 *   has to fit in RAM.
 * - `visit` gets the size of the bytes `content` hands out, the length of its slice for a bundled
 *   file and the size from `openFileEntry` for any other. An archive of an earlier version can
 *   name another size in the `s` of the line, see `file-entry.ts`, so a caller that writes a tar
 *   header or reserves space goes by this one.
 *
 * `concurrency` parallelises the entries **within** one archive - over a network destination
 * the per-entry round trip, not the bandwidth, is the limit, so ranged reads overlap well.
 * It never crosses the archive boundary: archives are still opened one at a time, so the
 * peak-disk guarantee holds unchanged. Callers whose output is order-dependent (the tar
 * download stream) pass 1 and get the historical strictly-serial behaviour. Note that at
 * concurrency N the per-file staging in the storage-restore callers holds up to N temp
 * files at once - bounded by the same setting.
 */
export async function forEachSnapshotFile(
    snapshot: OpenedSnapshot,
    files: readonly { file: IndexFileLine }[],
    visit: (file: IndexFileLine, content: NodeJS.ReadableStream, size: number) => Promise<void>,
    concurrency = 1,
    /** Opens no further entry once it aborts. */
    signal?: AbortSignal
): Promise<void> {
    // Symbolic links have no entry to open - their content is the target in the index, and
    // every caller handles them separately, after the files. Filtered here as well, because a
    // single caller that forgot would ask for entry `undefined` and take the whole restore
    // down with it rather than losing one link.
    const withPayload = files.filter((f) => !isSymlinkLine(f.file));
    assertSingleReferences(snapshot.index.entries, withPayload.map((f) => f.file));

    for (const [archiveName, group] of groupFilesByArchive(withPayload as { file: IndexFileLine }[])) {
        // The snapshot's own archive is already open; siblings are opened and released
        // one at a time.
        const opened: Pick<OpenedChainArchive, "source" | "manifest" | "masterKey"> & { dispose?: () => Promise<void> } =
            archiveName === undefined
                ? { source: snapshot.source, manifest: snapshot.manifest, masterKey: snapshot.masterKey }
                : await openChainArchive(snapshot.chain, archiveName);

        try {
            const entryGroups = [...groupFilesByEntry(group.map((g) => g.file))];

            // At 1 the caller needs strict order, not just "one at a time": the tar download
            // writes each entry into a single stream, so files must arrive in index order.
            if (concurrency <= 1) {
                for (const [key, entryFiles] of entryGroups) {
                    signal?.throwIfAborted();
                    const entry = snapshot.index.entries.get(key);
                    if (!entry) throw new Error(`Archive index is inconsistent: missing entry ${key}`);

                    if (!entry.bundle) {
                        const { stream, size } = await openFileEntry(opened.source, opened.manifest, entry, opened.masterKey, entryFiles[0]);
                        await visit(entryFiles[0], stream, size);
                        continue;
                    }

                    const payload = await readAll(
                        await openArchiveEntry(opened.source, opened.manifest, entry, opened.masterKey),
                        BUNDLE_READ_LIMIT
                    );
                    // Every slice is checked before the first file of the bundle is visited.
                    const slices = bundleSlices(payload, entryFiles);
                    for (const [i, file] of entryFiles.entries()) {
                        await visit(file, Readable.from([slices[i]]), slices[i].length);
                    }
                }
                continue;
            }

            // One gate across both levels below. A bundle holds many small files, and visiting
            // them one after another - as this used to - meant a full network round trip per
            // file even though the bytes were already in memory, which is exactly where a
            // restore of many small files crawled. Sharing the gate lets them go out in
            // parallel without entry-level and file-level concurrency multiplying.
            const gate = createConcurrencyGate(concurrency);
            const run = <T>(fn: () => Promise<T>) => gate(async () => {
                signal?.throwIfAborted();
                return fn();
            });

            await Promise.all(entryGroups.map(async ([key, entryFiles]) => {
                const entry = snapshot.index.entries.get(key);
                if (!entry) throw new Error(`Archive index is inconsistent: missing entry ${key}`);

                if (!entry.bundle) {
                    await run(async () => {
                        const { stream, size } = await openFileEntry(opened.source, opened.manifest, entry, opened.masterKey, entryFiles[0]);
                        await visit(entryFiles[0], stream, size);
                    });
                    return;
                }

                // Read under the gate too, so at most `concurrency` bundles are held in memory
                // at once. Released before the files below ask for their own slots.
                const payload = await run(async () => readAll(
                    await openArchiveEntry(opened.source, opened.manifest, entry, opened.masterKey),
                    BUNDLE_READ_LIMIT
                ));

                const slices = bundleSlices(payload, entryFiles);
                await Promise.all(entryFiles.map((file, i) => run(async () => {
                    await visit(file, Readable.from([slices[i]]), slices[i].length);
                })));
            }));
        } finally {
            if (opened.dispose) await opened.dispose();
        }
    }
}
