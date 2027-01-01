import { describe, it, expect, vi, beforeEach } from "vitest";

import { createFakeHost, type FakeHost } from "@/lib/testing/fake-host";
import { restore, prepareRestore } from "@/lib/adapters/database/sqlite/restore";
import type { HostKind } from "@/lib/transport/types";

const baseConfig = { mode: "local", path: "/data/app.sqlite" };

/** The sqlite3 dot command a recorded call issued, if any. */
function dotCommandOf(argv: string[]): string | undefined {
    return argv.find(a => /^\.(backup|restore) /.test(a));
}

function restoreHost(kind: HostKind, opts: { files?: Record<string, number>; code?: number; stderr?: string } = {}): FakeHost {
    return createFakeHost({
        kind,
        files: opts.files,
        onExec: (argv) => dotCommandOf(argv) ? { code: opts.code, stderr: opts.stderr } : { code: 0 },
    });
}

describe.each<HostKind>(["direct", "ssh"])("SQLite restore over a %s host", (kind) => {
    beforeEach(() => vi.clearAllMocks());

    it("needs no preparation", async () => {
        await expect(prepareRestore(baseConfig as never, [], createFakeHost({ kind })))
            .resolves.toBeUndefined();
    });

    it("restores through the .restore dot command", async () => {
        const host = restoreHost(kind);
        const result = await restore(baseConfig as never, "/tmp/in.sqlite", host);

        expect(result.success).toBe(true);
        const restoreCall = host.calls.exec.find(a => a.at(-1)?.startsWith(".restore"))!;
        expect(restoreCall).toContain("/data/app.sqlite");
    });

    it("lets sqlite3 copy an existing database and writes into the file an app may have open", async () => {
        const host = restoreHost(kind, { files: { "/data/app.sqlite": 4096 } });
        await restore(baseConfig as never, "/tmp/in.sqlite", host);

        const commands = host.calls.exec.map(dotCommandOf);
        expect(host.calls.exec[0]).toContain("/data/app.sqlite");
        expect(host.calls.exec.map((argv) => argv.at(-1))).toEqual([
            expect.stringMatching(/^\.backup \/data\/app\.sqlite\.bak-\d+$/),
            expect.stringMatching(/^\.restore /),
        ]);
        expect(commands).toHaveLength(2);
        // The file is never deleted under the app.
        expect(host.calls.exec.some((argv) => argv[0] === "rm")).toBe(false);
    });

    it("replaces an existing file that is no database, and keeps a copy of it", async () => {
        const host = createFakeHost({
            kind,
            files: { "/data/app.sqlite": 4096 },
            onExec: (argv) => (argv.at(-1)?.startsWith(".backup") ? { code: 1, stderr: "Error: file is not a database" } : { code: 0 }),
        });
        const result = await restore(baseConfig as never, "/tmp/in.sqlite", host);

        expect(result.success).toBe(true);
        expect(host.calls.exec.find((argv) => argv[0] === "cp")?.[2]).toMatch(/^\/data\/app\.sqlite\.bak-\d+$/);
        expect(host.calls.exec.find((argv) => argv[0] === "rm")).toEqual(["rm", "-f", "/data/app.sqlite", "/data/app.sqlite-wal", "/data/app.sqlite-shm", "/data/app.sqlite-journal"]);
    });

    it("leaves WAL mode when the page size of the backup differs, then restores", async () => {
        let attempts = 0;
        const host = createFakeHost({
            kind,
            files: { "/data/app.sqlite": 4096 },
            onExec: (argv) => (argv.at(-1)?.startsWith(".restore") && attempts++ === 0 ? { code: 1, stderr: "Error: attempt to write a readonly database" } : { code: 0 }),
        });
        const result = await restore(baseConfig as never, "/tmp/in.sqlite", host);

        expect(result.success).toBe(true);
        expect(host.calls.exec.map((argv) => argv.at(-1)).slice(-2)).toEqual(["PRAGMA journal_mode=DELETE;", expect.stringMatching(/^\.restore /)]);
    });

    it("asks to stop the app when the page size differs and the database is open", async () => {
        const host = createFakeHost({
            kind,
            files: { "/data/app.sqlite": 4096 },
            onExec: (argv) => {
                if (argv.at(-1)?.startsWith(".restore")) return { code: 1, stderr: "Error: attempt to write a readonly database" };
                return argv.at(-1)?.startsWith("PRAGMA") ? { code: 5, stderr: "Error: database is locked" } : { code: 0 };
            },
        });
        const result = await restore(baseConfig as never, "/tmp/in.sqlite", host);

        expect(result.success).toBe(false);
        expect(result.error).toMatch(/Stop the app/);
    });

    it("skips the safety copy when there is nothing to replace", async () => {
        const host = restoreHost(kind);
        await restore(baseConfig as never, "/tmp/in.sqlite", host);

        expect(host.calls.exec.some(a => a.at(-1)?.startsWith(".backup"))).toBe(false);
    });

    it("stops when the existing database cannot be copied", async () => {
        const host = createFakeHost({
            kind,
            files: { "/data/app.sqlite": 4096 },
            onExec: (argv) => argv.at(-1)?.startsWith(".backup") ? { code: 1, stderr: "permission denied" } : { code: 0 },
        });

        const result = await restore(baseConfig as never, "/tmp/in.sqlite", host);

        expect(result.success).toBe(false);
        expect(result.error).toContain("permission denied");
        // The original must still be there: nothing was written.
        expect(host.calls.exec).toHaveLength(1);
    });

    it("fails when sqlite3 exits non-zero", async () => {
        const host = restoreHost(kind, { code: 1, stderr: "not a database" });
        const result = await restore(baseConfig as never, "/tmp/in.sqlite", host);

        expect(result.success).toBe(false);
        expect(result.error).toContain("not a database");
    });

    it("reports progress through to completion", async () => {
        const seen: number[] = [];
        await restore(baseConfig as never, "/tmp/in.sqlite", restoreHost(kind), undefined, (p) => seen.push(p));

        expect(seen).toContain(50);
        expect(seen).toContain(100);
    });

    it("rejects a call made without a transport", async () => {
        const result = await restore(baseConfig as never, "/tmp/in.sqlite", undefined as never);

        expect(result.success).toBe(false);
        expect(result.error).toContain("requires an execution host");
    });
});
