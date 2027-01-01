import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFsStat } = vi.hoisted(() => ({ mockFsStat: vi.fn() }));

vi.mock("fs/promises", () => ({
    default: { stat: (...args: unknown[]) => mockFsStat(...args) },
    stat: (...args: unknown[]) => mockFsStat(...args),
}));

import { createFakeHost } from "@/lib/testing/fake-host";
import { dumpOne, listDumpEntries } from "@/lib/adapters/database/sqlite/dump";
import { restoreOne } from "@/lib/adapters/database/sqlite/restore";
import type { HostKind } from "@/lib/transport/types";

const baseConfig = { mode: "local", path: "/data/app.sqlite" };

describe.each<HostKind>(["direct", "ssh"])("SQLite single-database backup over a %s host", (kind) => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFsStat.mockResolvedValue({ size: 4096 });
    });

    it("always backs up the one configured file, whatever was selected", async () => {
        const host = createFakeHost({ kind });
        expect(await listDumpEntries(baseConfig as never, ["something-else"], host)).toEqual(["app.sqlite"]);
    });

    it("snapshots the file with .backup and reports its size", async () => {
        const host = createFakeHost({ kind, files: { "/data/app.sqlite": 4096 } });
        const { size } = await dumpOne(baseConfig as never, "app.sqlite", "/tmp/0001.sqlite", host);

        expect(size).toBe(4096);
        expect(host.calls.exec.some((argv) => argv.some((a) => a.startsWith(".backup")))).toBe(true);
    });

    it("throws when sqlite3 fails", async () => {
        const host = createFakeHost({ kind, files: { "/data/app.sqlite": 4096 }, onExec: () => ({ code: 1, stderr: "database is locked" }) });
        await expect(dumpOne(baseConfig as never, "app.sqlite", "/tmp/0001.sqlite", host)).rejects.toThrow(/database is locked/);
    });

    it("restores a renamed database into a sibling file", async () => {
        const host = createFakeHost({ kind });
        await restoreOne(baseConfig as never, "/tmp/restore-db-1.sqlite", "app-copy.sqlite", host, undefined, undefined, "app.sqlite");

        const restoreCall = host.calls.exec.find((argv) => argv.some((a) => a.startsWith(".restore")))!;
        expect(restoreCall).toContain("/data/app-copy.sqlite");
    });

    it("throws when the restore fails", async () => {
        const host = createFakeHost({
            kind,
            onExec: (argv) => (argv.some((a) => a.startsWith(".restore")) ? { code: 1, stderr: "not a database" } : { code: 0 }),
        });
        await expect(restoreOne(baseConfig as never, "/tmp/restore-db-1.sqlite", "app.sqlite", host, undefined, undefined, "app.sqlite"))
            .rejects.toThrow(/not a database/);
    });

    it("fails on a missing file instead of backing up the empty one sqlite3 would create", async () => {
        const host = createFakeHost({ kind });
        await expect(dumpOne(baseConfig as never, "app.sqlite", "/tmp/0001.sqlite", host)).rejects.toThrow(/not found/);
        expect(host.calls.exec).toEqual([]);
    });
});

describe.each<HostKind>(["direct", "ssh"])("SQLite connection with several files over a %s host", (kind) => {
    const config = {
        mode: "local",
        databases: [
            { name: "store", path: "/var/lib/netbird/store.db" },
            { name: "events.db", path: "/srv/events/events.db" },
        ],
    };
    const files = { "/var/lib/netbird/store.db": 10, "/srv/events/events.db": 20 };

    beforeEach(() => {
        vi.clearAllMocks();
        mockFsStat.mockResolvedValue({ size: 4096 });
    });

    it("backs up every file without a selection and only the picked ones with one", async () => {
        const host = createFakeHost({ kind, files });
        expect(await listDumpEntries(config as never, [], host)).toEqual(["store", "events.db"]);
        expect(await listDumpEntries(config as never, ["events.db"], host)).toEqual(["events.db"]);
    });

    it("fails the run for a picked database the connection no longer has", async () => {
        await expect(listDumpEntries(config as never, ["store", "idp.db"], createFakeHost({ kind, files }))).rejects.toThrow(/no database called idp.db/);
    });

    it("dumps the file of the named database", async () => {
        const host = createFakeHost({ kind, files });
        await dumpOne(config as never, "events.db", "/tmp/0002.sqlite", host);
        const call = host.calls.exec.find((argv) => argv.some((a) => a.startsWith(".backup")))!;
        expect(call).toContain("/srv/events/events.db");
    });

    it("restores into the file of the named database and a new name beside the original", async () => {
        const host = createFakeHost({ kind, files });
        await restoreOne(config as never, "/tmp/in.sqlite", "store", host, undefined, undefined, "events.db");
        await restoreOne(config as never, "/tmp/in.sqlite", "events-copy.db", host, undefined, undefined, "events.db");
        const targets = host.calls.exec.filter((argv) => argv.some((a) => a.startsWith(".restore"))).map((argv) => argv[3]);
        expect(targets).toEqual(["/var/lib/netbird/store.db", "/srv/events/events-copy.db"]);
    });
});
