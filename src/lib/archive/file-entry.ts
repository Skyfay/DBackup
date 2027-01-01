/**
 * The size of a file of a directory source as its entry holds it.
 *
 * The `s` of a file line is the size a restore writes into a tar header and the most bytes it lets
 * the entry inflate to. Archives without `exactFileSizes` in their manifest took `s` from the
 * listing of the source, while the bytes came from the copy collected after it. A file that changed
 * in between, like a log or a cache file of a live site, has another size in its entry than in its
 * line. Its bytes and its checksum `h` are right, only `s` is not.
 *
 * So a reader takes the size from the entry wherever it can: an uncompressed entry holds exactly its
 * plaintext (and the tag of its seal), a bundled file the length `l` of its slice. Only a compressed
 * standalone entry of such an archive gives its size by reading it, which `openFileEntry` does once
 * before the stream it hands out, bounded like a backup of the older whole-file format.
 */

import { plaintextSize } from "@/lib/crypto/entry-cipher";
import { bundleSliceOf, chainStreams, openArchiveEntry, sliceStream } from "./reader";
import { readAll } from "./sources";
import { DamagedBackupError, legacyInflateLimit } from "./limits";
import { ArchiveByteSource, ArchiveIndex, ArchiveManifest, entryKey, IndexEntryLine, IndexFileLine, isSymlinkLine } from "./types";

/**
 * The size of the plaintext a standalone entry of one file holds, when it is known without reading
 * the entry. Undefined for a compressed entry of an archive without `exactFileSizes`.
 *
 * @throws DamagedBackupError for an entry too short to hold the tag of its seal
 */
export function knownFileSize(manifest: ArchiveManifest, entry: IndexEntryLine, declaredSize: number): number | undefined {
    if (!entry.comp) {
        const size = entry.sealed ? plaintextSize(entry.size) : entry.size;
        if (!Number.isSafeInteger(size) || size < 0) {
            throw new DamagedBackupError(`entry ${entry.n} is too short for the tag of its seal`);
        }
        return size;
    }
    return manifest.exactFileSizes === true ? declaredSize : undefined;
}

/**
 * The most a compressed entry of an archive without `exactFileSizes` may inflate to while its size
 * is measured: what its line declares, or what a backup of the older whole-file format may inflate
 * to by its compressed size, whichever is more. The measuring keeps nothing, so the bound only
 * keeps a crafted entry from running the reader for hours.
 */
export function measureLimit(entry: IndexEntryLine, declaredSize: number): number {
    return Math.max(declaredSize, legacyInflateLimit(entry.size));
}

/** Counts the plaintext bytes of an entry by reading it once, keeping none of them. */
async function measureEntry(
    source: ArchiveByteSource,
    manifest: ArchiveManifest,
    entry: IndexEntryLine,
    masterKey: Buffer | undefined,
    declaredSize: number
): Promise<number> {
    const stream = await openArchiveEntry(source, manifest, entry, masterKey, measureLimit(entry, declaredSize));
    let size = 0;
    for await (const chunk of stream) size += (chunk as Buffer).length;
    return size;
}

/** A standalone entry of one file, opened, with the size of the bytes it hands out. */
export interface OpenedFileEntry {
    /** The size of the plaintext of the file, the bytes `stream` hands out. */
    size: number;
    stream: NodeJS.ReadableStream;
}

/**
 * Opens the standalone entry of one file with the size of its bytes, see the top of this file. The
 * stream fails with a `DamagedBackupError` at the first byte past that size, so whatever a caller
 * promised or reserved by `size` holds.
 *
 * @param file - The line of the file, whose `s` is taken as it is only where the entry cannot be
 *   wrong about it
 * @throws DamagedBackupError for a line without a valid `s`, which `openArchiveEntry` refuses too
 */
export async function openFileEntry(
    source: ArchiveByteSource,
    manifest: ArchiveManifest,
    entry: IndexEntryLine,
    masterKey: Buffer | undefined,
    file: Pick<IndexFileLine, "s">
): Promise<OpenedFileEntry> {
    const declared = file.s;
    if (!(typeof declared === "number" && Number.isSafeInteger(declared) && declared >= 0)) {
        throw new DamagedBackupError(`entry ${entry.n} has no valid declared size to read it by`);
    }
    const size = knownFileSize(manifest, entry, declared)
        ?? await measureEntry(source, manifest, entry, masterKey, declared);
    return { size, stream: await openArchiveEntry(source, manifest, entry, masterKey, size) };
}

/**
 * Opens a single logical file as a plaintext stream.
 *
 * For a bundled file this fetches the whole bundle (a few MB at most) and slices it, which
 * is why bundling does not cost random access in practice.
 */
export async function openArchiveFile(
    source: ArchiveByteSource,
    manifest: ArchiveManifest,
    index: ArchiveIndex,
    file: IndexFileLine,
    masterKey?: Buffer
): Promise<NodeJS.ReadableStream> {
    // A symbolic link is the one index line with nothing to open: its content is the target
    // string in the index itself. Callers branch on it before they get here, so reaching this
    // point means a caller forgot - which has to say so rather than fail later as a confusing
    // "missing entry undefined".
    if (isSymlinkLine(file)) {
        throw new Error(`'${file.p}' is a symbolic link and has no content to read - handle it via its 'lnk' target`);
    }

    const entry = file.n === undefined ? undefined : index.entries.get(entryKey(file.a, file.n));
    if (!entry) {
        throw new Error(`Archive index is inconsistent: file '${file.p}' references missing entry ${file.n}`);
    }

    // Checked before the entry is fetched, the end of the payload by the slice itself.
    const slice = entry.bundle || file.o !== undefined || file.l !== undefined ? bundleSliceOf(file) : undefined;
    if (!slice) return (await openFileEntry(source, manifest, entry, masterKey, file)).stream;
    const stream = await openArchiveEntry(source, manifest, entry, masterKey, file.s);
    // Same reasoning as chainStreams: a `.pipe()` here would strand an error from the
    // entry stream, so the slice is attached with pipeline instead.
    return chainStreams(stream, [sliceStream(slice.start, slice.end - slice.start, file.p)]);
}

/** Convenience wrapper returning a file's full contents. */
export async function readArchiveFile(
    source: ArchiveByteSource,
    manifest: ArchiveManifest,
    index: ArchiveIndex,
    file: IndexFileLine,
    masterKey?: Buffer
): Promise<Buffer> {
    return readAll(await openArchiveFile(source, manifest, index, file, masterKey));
}
