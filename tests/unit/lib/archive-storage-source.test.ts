import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
import { Readable } from "stream";
import { createReadStream } from "fs";
import { openStorageArchiveSource } from "@/lib/archive/storage-source";
import { createArchive } from "@/lib/archive/writer";
import { readArchiveManifest, readArchiveIndex } from "@/lib/archive/reader";
import { readArchiveFile } from "@/lib/archive/file-entry";
import { readAll } from "@/lib/archive/sources";
import type { StorageAdapter } from "@/lib/core/interfaces";
import type { ArchiveSourceEntry } from "@/lib/archive/types";

vi.mock("@/lib/prisma", () => ({ default: {} }));

const MASTER_KEY = Buffer.alloc(32, 0x7c);

let workDir: string;

beforeEach(async () => {
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), "archive-source-test-"));
});

afterEach(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
});

/** Adapter that serves ranges natively, like S3, SFTP or the local filesystem. */
function rangedAdapter(archivePath: string, calls: { ranges: [number, number][]; downloads: number }): StorageAdapter {
    return {
        id: "ranged", type: "storage", name: "Ranged", configSchema: {} as never,
        upload: vi.fn(), list: vi.fn(), delete: vi.fn(), test: vi.fn(),
        download: vi.fn(async () => { calls.downloads++; return true; }),
        downloadRange: async (_config: unknown, _remotePath: string, start: number, end: number) => {
            calls.ranges.push([start, end]);
            if (end < start) return Readable.from([]);
            return createReadStream(archivePath, { start, end });
        },
    } as unknown as StorageAdapter;
}

/** Adapter without range support, like Dropbox or FTP. */
function plainAdapter(archivePath: string, calls: { downloads: number }): StorageAdapter {
    return {
        id: "plain", type: "storage", name: "Plain", configSchema: {} as never,
        upload: vi.fn(), list: vi.fn(), delete: vi.fn(), test: vi.fn(),
        download: async (_config: unknown, _remotePath: string, localPath: unknown) => {
            calls.downloads++;
            await fs.copyFile(archivePath, localPath as string);
            return true;
        },
    } as unknown as StorageAdapter;
}

/**
 * Declares range support but cannot deliver it - an SSH server without an SFTP subsystem,
 * an expired token, a proxy that strips Range headers.
 */
function brokenRangeAdapter(archivePath: string, calls: { rangeAttempts: number; downloads: number }): StorageAdapter {
    return {
        id: "broken-range", type: "storage", name: "Broken Range", configSchema: {} as never,
        upload: vi.fn(), list: vi.fn(), delete: vi.fn(), test: vi.fn(),
        download: async (_config: unknown, _remotePath: string, localPath: unknown) => {
            calls.downloads++;
            await fs.copyFile(archivePath, localPath as string);
            return true;
        },
        downloadRange: async () => {
            calls.rangeAttempts++;
            throw new Error("Range requests are not available on this server");
        },
    } as unknown as StorageAdapter;
}

async function buildArchive(encrypted: boolean) {
    const sourceDir = path.join(workDir, "src");
    await fs.mkdir(sourceDir, { recursive: true });

    const contents: Record<string, Buffer> = {
        "www/index.php": Buffer.from("<?php echo 1; ?>\n".repeat(10)),
        "www/big.bin": crypto.randomBytes(300_000),
        "www/small.txt": Buffer.from("tiny"),
    };
    const files = [];
    for (const [rel, content] of Object.entries(contents)) {
        const target = path.join(sourceDir, rel);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, content);
        files.push({ path: rel, size: content.length, mtime: "2026-07-22T10:00:00.000Z" });
    }

    const entries: ArchiveSourceEntry[] = [{
        kind: "directory", jobSourceId: "src-1", label: "Test", localPath: sourceDir, excludePatterns: [], files,
    }];

    const archivePath = path.join(workDir, "backup.tar");
    await createArchive(entries, archivePath, {
        sourceType: "directory-only",
        compression: "GZIP",
        ...(encrypted ? { encryption: { masterKey: MASTER_KEY, profileId: "p1" } } : {}),
    });

    return { archivePath, contents, size: (await fs.stat(archivePath)).size };
}

describe("openStorageArchiveSource", () => {
    it("serves entries by range without ever downloading the archive", async () => {
        const { archivePath, contents, size } = await buildArchive(true);
        const calls = { ranges: [] as [number, number][], downloads: 0 };
        const adapter = rangedAdapter(archivePath, calls);

        const managed = await openStorageArchiveSource(adapter, {} as never, "backup.tar", size);
        try {
            expect(managed.ranged).toBe(true);

            const manifest = await readArchiveManifest(managed.source);
            const index = await readArchiveIndex(managed.source, manifest, { masterKey: MASTER_KEY });

            for (const [rel, expected] of Object.entries(contents)) {
                const line = index.files.find((f) => f.p === rel)!;
                const actual = await readArchiveFile(managed.source, manifest, index, line, MASTER_KEY);
                expect(actual.equals(expected)).toBe(true);
            }

            expect(calls.downloads).toBe(0);
            // Every read stayed well inside the archive - no full-file transfer in disguise.
            expect(calls.ranges.length).toBeGreaterThan(0);
            for (const [start, end] of calls.ranges) {
                expect(start).toBeGreaterThanOrEqual(0);
                expect(end).toBeLessThan(size);
            }
        } finally {
            await managed.dispose();
        }
    });

    it("falls back to a single download for adapters without range support", async () => {
        const { archivePath, contents, size } = await buildArchive(true);
        const calls = { downloads: 0 };
        const adapter = plainAdapter(archivePath, calls);

        const managed = await openStorageArchiveSource(adapter, {} as never, "backup.tar", size);
        try {
            expect(managed.ranged).toBe(false);

            const manifest = await readArchiveManifest(managed.source);
            const index = await readArchiveIndex(managed.source, manifest, { masterKey: MASTER_KEY });

            for (const [rel, expected] of Object.entries(contents)) {
                const line = index.files.find((f) => f.p === rel)!;
                const actual = await readArchiveFile(managed.source, manifest, index, line, MASTER_KEY);
                expect(actual.equals(expected)).toBe(true);
            }

            // Downloaded once for the whole restore, not once per file.
            expect(calls.downloads).toBe(1);
        } finally {
            await managed.dispose();
        }
    });

    it("falls back to fetching the archive when a ranged read fails at runtime", async () => {
        // Declaring the capability is not the same as having it. Failing the restore here
        // would be the wrong answer when a plain download would have worked.
        const { archivePath, contents, size } = await buildArchive(true);
        const calls = { rangeAttempts: 0, downloads: 0 };
        const adapter = brokenRangeAdapter(archivePath, calls);

        const managed = await openStorageArchiveSource(adapter, {} as never, "backup.tar", size);
        try {
            const manifest = await readArchiveManifest(managed.source);
            const index = await readArchiveIndex(managed.source, manifest, { masterKey: MASTER_KEY });

            for (const [rel, expected] of Object.entries(contents)) {
                const line = index.files.find((f) => f.p === rel)!;
                const actual = await readArchiveFile(managed.source, manifest, index, line, MASTER_KEY);
                expect(actual.equals(expected), `content mismatch for ${rel}`).toBe(true);
            }

            expect(calls.rangeAttempts).toBeGreaterThan(0);
            // Fetched once, not once per read.
            expect(calls.downloads).toBe(1);
        } finally {
            await managed.dispose();
        }
    });

    it("removes the fallback temp file on dispose", async () => {
        const { archivePath, size } = await buildArchive(false);
        const calls = { rangeAttempts: 0, downloads: 0 };
        // Scoped to this process. Vitest runs test files in parallel forks that share the OS
        // temp directory, and two other suites open storage archive sources of their own - a
        // plain prefix count picks theirs up mid-flight and fails at random.
        const ownPrefix = `archive-fetch-${process.pid}-`;
        const countOwn = async () => (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith(ownPrefix)).length;
        const before = await countOwn();

        const managed = await openStorageArchiveSource(brokenRangeAdapter(archivePath, calls), {} as never, "backup.tar", size);
        await readArchiveManifest(managed.source);
        await managed.dispose();

        expect(await countOwn()).toBe(before);
    });

    it("downloads the archive once when reads that run side by side all fail their range", async () => {
        const { archivePath, size } = await buildArchive(false);
        const calls = { rangeAttempts: 0, downloads: 0 };
        const ownPrefix = `archive-fetch-${process.pid}-`;
        const countOwn = async () => (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith(ownPrefix)).length;
        const before = await countOwn();

        const managed = await openStorageArchiveSource(brokenRangeAdapter(archivePath, calls), {} as never, "backup.tar", size);
        const reads = await Promise.all(Array.from({ length: 8 }, (_, i) => managed.source.read(i * 512, i * 512 + 511).then(readAll)));

        expect(reads.every((bytes) => bytes.length === 512)).toBe(true);
        expect(calls.rangeAttempts).toBe(8);
        expect(calls.downloads).toBe(1);

        await managed.dispose();
        expect(await countOwn()).toBe(before);
    });

    it("promises the fallback copy its temporary space and gives it back on dispose", async () => {
        const { archivePath, size } = await buildArchive(false);
        const { promisedTempSpace } = await import("@/services/restore/temp-space");
        const before = promisedTempSpace();

        let promisedDuringDownload = -1;
        const adapter = brokenRangeAdapter(archivePath, { rangeAttempts: 0, downloads: 0 });
        const download = adapter.download;
        adapter.download = (async (...args: Parameters<StorageAdapter["download"]>) => {
            promisedDuringDownload = promisedTempSpace();
            return download(...args);
        }) as StorageAdapter["download"];

        const managed = await openStorageArchiveSource(adapter, {} as never, "backup.tar", size);
        await readArchiveManifest(managed.source);
        expect(promisedDuringDownload).toBe(before + size);

        await managed.dispose();
        expect(promisedTempSpace()).toBe(before);
    });

    it("refuses the fallback copy when the temporary folder has no room for it", async () => {
        const { archivePath } = await buildArchive(false);
        const calls = { rangeAttempts: 0, downloads: 0 };
        const managed = await openStorageArchiveSource(brokenRangeAdapter(archivePath, calls), {} as never, "backup.tar", Number.MAX_SAFE_INTEGER);

        await expect(managed.source.read(0, 511)).rejects.toThrow(/temporary space/);
        expect(calls.downloads).toBe(0);
        await managed.dispose();
    });

    it("produces byte-identical results on both paths", async () => {
        const { archivePath, size } = await buildArchive(false);
        const ranged = await openStorageArchiveSource(
            rangedAdapter(archivePath, { ranges: [], downloads: 0 }), {} as never, "backup.tar", size
        );
        const plain = await openStorageArchiveSource(
            plainAdapter(archivePath, { downloads: 0 }), {} as never, "backup.tar", size
        );

        try {
            const manifestA = await readArchiveManifest(ranged.source);
            const manifestB = await readArchiveManifest(plain.source);
            expect(manifestA).toEqual(manifestB);

            const indexA = await readArchiveIndex(ranged.source, manifestA);
            const indexB = await readArchiveIndex(plain.source, manifestB);

            for (const line of indexA.files) {
                const a = await readArchiveFile(ranged.source, manifestA, indexA, line);
                const b = await readArchiveFile(plain.source, manifestB, indexB, indexB.files.find((f) => f.p === line.p)!);
                expect(a.equals(b)).toBe(true);
            }
        } finally {
            await ranged.dispose();
            await plain.dispose();
        }
    });

    it("removes its temp file on dispose", async () => {
        const { archivePath, size } = await buildArchive(false);
        const managed = await openStorageArchiveSource(
            plainAdapter(archivePath, { downloads: 0 }), {} as never, "backup.tar", size
        );

        // Reading works before dispose and the bytes come from a real temp file.
        expect((await readAll(await managed.source.read(0, 511))).length).toBe(512);
        await managed.dispose();

        await expect(managed.source.read(0, 511).then(readAll)).rejects.toThrow();
    });

    it("surfaces a failed download instead of returning an empty source", async () => {
        const adapter = {
            id: "broken", type: "storage", name: "Broken", configSchema: {} as never,
            upload: vi.fn(), list: vi.fn(), delete: vi.fn(), test: vi.fn(),
            download: async () => false,
        } as unknown as StorageAdapter;

        await expect(openStorageArchiveSource(adapter, {} as never, "backup.tar", 10))
            .rejects.toThrow(/failed to download archive/i);
    });
});
