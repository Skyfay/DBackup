// @vitest-environment node
/**
 * The writer takes the SHA-256 and MD5 of the whole archive while it writes it, and the upload
 * stores those in `.meta.json` without reading the file again. They are only worth that while they
 * are the checksums of the file on disk, for every kind of archive the writer makes.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { createArchive } from "@/lib/archive/writer";
import { calculateFileChecksums } from "@/lib/crypto/checksum";
import type { ArchiveSourceEntry, CreateArchiveOptions } from "@/lib/archive/types";

let workDir: string;
beforeEach(async () => { workDir = await fs.mkdtemp(path.join(os.tmpdir(), "archive-checksums-")); });
afterEach(async () => { await fs.rm(workDir, { recursive: true, force: true }); });

/** Two dumps of a few MB that compress poorly, and a folder with small and larger files. */
async function sources(): Promise<ArchiveSourceEntry[]> {
    const dumps = path.join(workDir, "dumps");
    const root = path.join(workDir, "folder");
    await fs.mkdir(dumps);
    await fs.mkdir(root);
    await fs.writeFile(path.join(dumps, "0001.bak"), crypto.randomBytes(3 * 1024 * 1024 + 17));
    await fs.writeFile(path.join(dumps, "0002.bak"), Buffer.alloc(2 * 1024 * 1024, "a"));
    await fs.writeFile(path.join(root, "small.txt"), "a small file");
    await fs.writeFile(path.join(root, "large.bin"), crypto.randomBytes(300 * 1024));
    return [
        { kind: "database", dbName: "shop", path: path.join(dumps, "0001.bak"), format: "bak" },
        { kind: "database", dbName: "erp", path: path.join(dumps, "0002.bak"), format: "bak" },
        {
            kind: "directory", jobSourceId: "src-1", label: "folder", localPath: root, excludePatterns: [],
            files: [
                { path: "small.txt", size: 12, mtime: "2026-11-24T00:00:00.000Z" },
                { path: "large.bin", size: 300 * 1024, mtime: "2026-11-24T00:00:00.000Z" },
            ],
        },
    ];
}

const encryption = { masterKey: Buffer.alloc(32, 7), profileId: "p" };

describe("the checksums the writer takes of the archive", () => {
    it.each<[string, Partial<CreateArchiveOptions>]>([
        ["a plain archive", {}],
        ["a compressed archive", { compression: "GZIP" }],
        ["an encrypted archive", { encryption }],
        ["a compressed and encrypted archive with entries written ahead", { compression: "BROTLI", encryption, concurrency: 4 }],
    ])("are those of the file on disk for %s", async (_name, options) => {
        const archive = path.join(workDir, "backup.tar");
        const { checksums } = await createArchive(await sources(), archive, { sourceType: "mssql", ...options });

        expect(checksums).toEqual(await calculateFileChecksums(archive));
    });
});
