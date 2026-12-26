// @vitest-environment node
/**
 * Archives of earlier versions took the `s` of a file line from the listing of the source, while the
 * bytes came from the copy collected after it. A file that changed in between, like a log or a cache
 * file of a live site, has another size in its entry than in its line, with the right bytes and the
 * right checksum. A download of such a file failed with "Size mismatch" from the tar it writes, and a
 * file that grew failed every restore as damaged. These archives are built the way those versions
 * left them: the manifest without `exactFileSizes`, the index with the size of the listing.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { gzipSync } from "zlib";
import { pipeline } from "stream/promises";
import { extract, pack } from "tar-stream";
import { createArchive } from "@/lib/archive/writer";
import { forEachSnapshotFile } from "@/lib/archive/chain-source";
import { extractArchiveFrom } from "@/lib/archive/extract";
import { knownFileSize, measureLimit, openArchiveFile } from "@/lib/archive/file-entry";
import { readArchiveIndex, readArchiveManifest } from "@/lib/archive/reader";
import { bufferSource, localFileSource, readAll } from "@/lib/archive/sources";
import { DamagedBackupError, legacyInflateLimit } from "@/lib/archive/limits";
import { entryKey, type ArchiveByteSource, type ArchiveIndex, type ArchiveManifest, type IndexEntryLine, type IndexFileLine } from "@/lib/archive/types";

const SRC = "src-1";
const MTIME = "2026-11-05T00:00:00.000Z";

/** Text that compresses, so the writer stores it gzipped. */
const text = (lines: number, word: string) => Buffer.from(Array.from({ length: lines }, (_, i) => `${i} GET /${word} 200\n`).join(""));

/** What each file holds, and the size the listing reported for it before it changed. */
const FILES: Record<string, { content: Buffer; listed: number }> = {
    "logs/access.log": { content: text(4000, "index.html"), listed: 1000 },
    "logs/cache.dat": { content: text(50, "cache"), listed: 90_000 },
    "static/photo.jpg": { content: crypto.randomBytes(30_000), listed: 12 },
    "static/same.txt": { content: text(300, "same"), listed: -1 },
};
const listedSize = (p: string) => (FILES[p].listed >= 0 ? FILES[p].listed : FILES[p].content.length);

let workDir: string;
beforeEach(async () => { workDir = await fs.mkdtemp(path.join(os.tmpdir(), "legacy-sizes-")); });
afterEach(async () => { await fs.rm(workDir, { recursive: true, force: true }); });

/**
 * Writes an archive of `FILES`, then turns it into one of an earlier version: the flag leaves the
 * manifest, which keeps its length since JSON takes the blanks, and the lines take the listed sizes.
 */
async function legacyArchive(encrypted: boolean) {
    const root = path.join(workDir, "src");
    for (const [p, { content }] of Object.entries(FILES)) {
        await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
        await fs.writeFile(path.join(root, p), content);
    }
    const archivePath = path.join(workDir, "backup.tar");
    const masterKey = encrypted ? Buffer.alloc(32, 9) : undefined;
    await createArchive([{
        kind: "directory", jobSourceId: SRC, label: "site", localPath: root, excludePatterns: [],
        files: Object.entries(FILES).map(([p, { content }]) => ({ path: p, size: content.length, mtime: MTIME })),
    }], archivePath, {
        sourceType: "directory-only", compression: "GZIP",
        ...(masterKey ? { encryption: { masterKey, profileId: "p" } } : {}),
    });

    const bytes = await fs.readFile(archivePath);
    const flag = Buffer.from(`"exactFileSizes": true,`);
    const at = bytes.indexOf(flag);
    expect(at, "the writer marks its sizes as exact").toBeGreaterThan(0);
    bytes.fill(" ", at, at + flag.length);
    await fs.writeFile(archivePath, bytes);

    const source = await localFileSource(archivePath);
    const manifest = await readArchiveManifest(source);
    expect(manifest.exactFileSizes).toBeUndefined();
    const real = await readArchiveIndex(source, manifest, { masterKey });
    const index: ArchiveIndex = { ...real, files: real.files.map((file) => ({ ...file, s: listedSize(file.p) })) };
    return { archivePath, source, manifest, index, masterKey };
}

/** The snapshot the read core takes, for an archive without a chain. */
const snapshotOf = (archive: Awaited<ReturnType<typeof legacyArchive>>) => ({
    source: archive.source, manifest: archive.manifest, index: archive.index, masterKey: archive.masterKey,
    chain: { adapter: {} as never, config: {} as never, snapshotPath: "backup.tar", resolveMasterKey: async () => archive.masterKey! },
});

describe.each([["unencrypted", false], ["encrypted with bundles", true]])("a %s backup of a site whose files changed while it was collected", (_name, encrypted) => {
    it.each([1, 4])("hands every file out whole with the size of its bytes, at concurrency %i", async (concurrency) => {
        const archive = await legacyArchive(encrypted);
        const read = new Map<string, { bytes: Buffer; size: number }>();

        await forEachSnapshotFile(snapshotOf(archive), archive.index.files.map((file) => ({ file })), async (file, content, size) => {
            read.set(file.p, { bytes: await readAll(content), size });
        }, concurrency);

        for (const [p, { content }] of Object.entries(FILES)) {
            expect(read.get(p)?.bytes.equals(content), p).toBe(true);
            expect(read.get(p)?.size, p).toBe(content.length);
        }
    });

    it("downloads as a tar that holds every file, where it failed with a size mismatch before", async () => {
        const archive = await legacyArchive(encrypted);
        const tarPack = pack();
        const unpacked = new Map<string, Buffer>();
        const reader = extract();
        reader.on("entry", (header, stream, next) => {
            readAll(stream).then((bytes) => { unpacked.set(header.name, bytes); next(); }, next);
        });
        const done = pipeline(tarPack, reader);

        await forEachSnapshotFile(snapshotOf(archive), archive.index.files.map((file) => ({ file })), async (file, content, size) => {
            await pipeline(content, tarPack.entry({ name: file.p, size }));
        });
        tarPack.finalize();
        await done;

        for (const [p, { content }] of Object.entries(FILES)) {
            expect(unpacked.get(p)?.equals(content), p).toBe(true);
        }
    });

    it("reads a single file whole, the one that grew too", async () => {
        const archive = await legacyArchive(encrypted);
        const grown = archive.index.files.find((file) => file.p === "logs/access.log")!;

        const bytes = await readAll(await openArchiveFile(archive.source, archive.manifest, archive.index, grown, archive.masterKey));
        expect(bytes.equals(FILES["logs/access.log"].content)).toBe(true);
    });
});

describe("an unencrypted backup of an earlier version extracted to a folder", () => {
    it("writes every file whole, the ones that grew and shrank included", async () => {
        const archive = await legacyArchive(false);
        const out = path.join(workDir, "out");

        await extractArchiveFrom(archive.source, out, { sidecarBytes: indexBytesOf(archive.index) });

        for (const [p, { content }] of Object.entries(FILES)) {
            expect((await fs.readFile(path.join(out, "sources", SRC, p))).equals(content), p).toBe(true);
        }
    });
});

/** The NDJSON of an index, gzipped like an unencrypted sidecar. */
function indexBytesOf(index: ArchiveIndex): Buffer {
    const lines = [index.header, ...index.entries.values(), ...index.databases, ...index.directories, ...index.files];
    return gzipSync(lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
}

describe("the size of a file of a backup", () => {
    const manifest = { exactFileSizes: undefined } as unknown as ArchiveManifest;
    const entry = (over: Partial<IndexEntryLine>): IndexEntryLine => ({ k: "e", n: 1, member: "m", off: 0, size: 1000, ...over });

    it("is the size of an uncompressed entry, less the tag of its seal, whatever its line says", () => {
        expect(knownFileSize(manifest, entry({}), 5)).toBe(1000);
        expect(knownFileSize(manifest, entry({ sealed: true }), 5)).toBe(984);
    });

    it("is refused as damaged for a sealed entry shorter than its tag", () => {
        expect(() => knownFileSize(manifest, entry({ sealed: true, size: 3 }), 0)).toThrow(DamagedBackupError);
    });

    it("is the size of its line for a compressed entry of a backup that marks its sizes as exact", () => {
        expect(knownFileSize({ exactFileSizes: true } as ArchiveManifest, entry({ comp: "GZIP" }), 5)).toBe(5);
    });

    it("is measured for a compressed entry of an earlier version, bounded like a whole-file backup", () => {
        expect(knownFileSize(manifest, entry({ comp: "GZIP" }), 5)).toBeUndefined();
        expect(measureLimit(entry({ comp: "BROTLI", size: 100 }), 5)).toBe(legacyInflateLimit(100));
        expect(measureLimit(entry({ comp: "BROTLI", size: 100 }), legacyInflateLimit(100) + 1)).toBe(legacyInflateLimit(100) + 1);
    });
});

describe("a backup that marks its sizes as exact", () => {
    it("still stops a compressed file at the size of its line", async () => {
        const content = text(2000, "x");
        const payload = gzipSync(content);
        const source: ArchiveByteSource = bufferSource(payload);
        const index: ArchiveIndex = {
            header: { k: "h", v: 2, createdAt: MTIME, archive: "a.tar" },
            entries: new Map([[entryKey(undefined, 1), { k: "e", n: 1, member: "m", off: 0, size: payload.length, comp: "GZIP" }]]),
            databases: [], directories: [], files: [],
        } as unknown as ArchiveIndex;
        const file: IndexFileLine = { k: "f", src: SRC, p: "x.log", s: 100, m: MTIME, n: 1 };
        const marked = { version: 2, exactFileSizes: true, compression: "GZIP" } as ArchiveManifest;

        await expect(openArchiveFile(source, marked, index, file).then(readAll)).rejects.toBeInstanceOf(DamagedBackupError);
    });
});
