// @vitest-environment node
import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DirectHost } from "@/lib/transport";
import { PermissionError, ValidationError } from "@/lib/logging/errors";
import { createTargetFile, inspectTargetFile } from "@/lib/adapters/database/sqlite/target-file";
import {
    assertDistinctTargets, assertFileConfirmed, mayPickAnyPath, resolveFileTarget, shownTarget,
    OTHER_FOLDER_LOCAL_REFUSED, OTHER_FOLDER_REFUSED, OWN_FOLDER_REFUSED, type FileSource, type FileTarget,
} from "@/services/restore/file-targets";
import type { RestoreCaller } from "@/services/restore/restore-targets";

/**
 * Who restores a SQLite or Firebird database where. The files are real ones in a temporary folder,
 * with real links, looked at by the same shell script that runs on an SSH server.
 */

const own = vi.hoisted(() => ({ refusal: vi.fn(async (): Promise<string | null> => null) }));
vi.mock("@/lib/adapters/own-data", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/adapters/own-data")>()),
    ownDataRefusal: own.refusal,
}));

const HOME = "default";
const OTHER_TENANT = "acme";
const SQLITE = "SQLite format 3\0";

const callers = {
    operator: { isPlatformAdmin: false, authMethod: "session", tenantId: HOME, permissions: ["storage:restore", "sources:view"] },
    editor: { isPlatformAdmin: false, authMethod: "session", tenantId: HOME, permissions: ["storage:restore", "sources:view", "sources:write"] },
    admin: { isPlatformAdmin: true, authMethod: "session", tenantId: HOME, permissions: ["storage:restore", "sources:write"] },
    operatorKey: { isPlatformAdmin: false, authMethod: "apikey", tenantId: HOME, permissions: ["storage:restore", "sources:view"] },
    editorKey: { isPlatformAdmin: false, authMethod: "apikey", tenantId: HOME, permissions: ["storage:restore", "sources:write"] },
    adminElsewhere: { isPlatformAdmin: true, authMethod: "session", tenantId: OTHER_TENANT, permissions: [] },
    editorElsewhere: { isPlatformAdmin: false, authMethod: "session", tenantId: OTHER_TENANT, permissions: ["storage:restore", "sources:write"] },
    allTenants: { isPlatformAdmin: true, authMethod: "session", tenantId: null, allTenants: true, permissions: ["sources:write"] },
} satisfies Record<string, RestoreCaller>;
type Who = keyof typeof callers;

let dir: string;
const host = new DirectHost();
const at = (name: string) => path.join(dir, name);

beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "dbackup-targets-")));
    await fs.mkdir(at("data/app2"), { recursive: true });
    for (const file of ["data/shop.db", "data/app2/shop.db", "data/orders.db"]) await fs.writeFile(at(file), SQLITE);
    await fs.writeFile(at("data/readme.txt"), "no database");
    own.refusal.mockResolvedValue(null);
});
afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
});

const sqlite = (mode: "ssh" | "local"): FileSource => ({
    id: "src", tenantId: HOME, engine: "sqlite",
    config: { mode, databases: [{ name: "shop.db", path: at("data/shop.db") }, { name: "app2-shop.db", path: at("data/app2/shop.db") }] },
});
const resolve = (who: Who, source: FileSource, request: { originalName?: string; name?: string; path?: string }) =>
    resolveFileTarget(source, { originalName: "shop.db", ...request }, callers[who], () => host);

/** What becomes of a target: its state, or `denied` for a missing right and `invalid` for a wrong path. */
async function outcome(who: Who, source: FileSource, request: { originalName?: string; name?: string; path?: string }): Promise<string> {
    try {
        const target = await resolve(who, source, request);
        return target.state;
    } catch (error) {
        if (error instanceof PermissionError) return "denied";
        if (error instanceof ValidationError) return "invalid";
        throw error;
    }
}

describe("who picks any path", () => {
    it.each([
        ["operator", false, false], ["editor", true, false], ["admin", true, true], ["operatorKey", false, false], ["editorKey", true, false],
        ["adminElsewhere", true, false], ["editorElsewhere", false, false], ["allTenants", false, false],
    ] as [Who, boolean, boolean][])("%s: over SSH %s, on the DBackup server %s", (who, ssh, local) => {
        expect(mayPickAnyPath(callers[who], sqlite("ssh"))).toBe(ssh);
        expect(mayPickAnyPath(callers[who], sqlite("local"))).toBe(local);
    });

    it("nobody without a caller", () => {
        expect(mayPickAnyPath(undefined, sqlite("ssh"))).toBe(false);
    });
});

describe("a SQLite target by role", () => {
    const limited: [Who, "ssh" | "local"][] = [
        ["operator", "ssh"], ["operator", "local"], ["operatorKey", "ssh"], ["operatorKey", "local"], ["editor", "local"], ["editorKey", "local"], ["editorElsewhere", "ssh"], ["adminElsewhere", "local"],
    ];
    const free: [Who, "ssh" | "local"][] = [["editor", "ssh"], ["editorKey", "ssh"], ["admin", "ssh"], ["admin", "local"]];

    it.each(limited)("%s over %s overwrites saved files and adds new ones beside them, nothing else", async (who, mode) => {
        const source = sqlite(mode);
        expect(await outcome(who, source, { name: "shop.db" })).toBe("saved");
        expect(await outcome(who, source, { path: at("data/app2/shop.db") })).toBe("saved");
        expect(await outcome(who, source, { name: "shop-copy.db" })).toBe("new");
        expect(await outcome(who, source, { path: at("data/app2/shop-copy.db") })).toBe("new");
        expect(await outcome(who, source, { name: "orders.db" })).toBe("denied");
        expect(await outcome(who, source, { path: at("data/orders.db") })).toBe("denied");
        expect(await outcome(who, source, { path: at("elsewhere/shop.db") })).toBe("denied");
        expect(await outcome(who, source, { path: at("data/app2/new/shop.db") })).toBe("denied");
        expect(await outcome(who, source, { path: "/etc/passwd" })).toBe("denied");
        await expect(resolve(who, source, { path: at("x/shop.db") })).rejects.toThrow(mode === "local" ? OTHER_FOLDER_LOCAL_REFUSED : OTHER_FOLDER_REFUSED);
    });

    it.each(free)("%s over %s goes anywhere, with a file that is there marked as unsaved", async (who, mode) => {
        const source = sqlite(mode);
        expect(await resolve(who, source, { path: at("restore/app2/shop.db") })).toMatchObject({
            state: "new", database: null, path: at("restore/app2/shop.db"), newFolders: [at("restore"), at("restore/app2")],
        });
        expect(await outcome(who, source, { path: at("data/orders.db") })).toBe("unsaved");
        expect(await outcome(who, source, { path: at("data/readme.txt") })).toBe("invalid");
        expect(await outcome(who, source, { path: at("data/app2") })).toBe("invalid");
    });

    it("keeps a database in its own folder when only its name changes", async () => {
        const target = await resolve("operator", sqlite("ssh"), { originalName: "app2-shop.db", name: "old.db" });
        expect(target.path).toBe(at("data/app2/old.db"));
    });

    it("refuses the folders of DBackup itself to everyone", async () => {
        own.refusal.mockResolvedValue((await import("@/lib/adapters/own-data")).OWN_DATA_REFUSED);
        await expect(resolve("admin", sqlite("local"), { path: at("data/dbackup-copy.db") })).rejects.toThrow(OWN_FOLDER_REFUSED);
    });

    it.each(["relative.db", "/data/../etc/x.db", "/data/./x.db", "/data/", "", "/data/x.db-wal", "/data/a\nb.db"])("refuses the path %j", async (wrong) => {
        expect(await outcome("admin", sqlite("ssh"), { path: wrong })).toBe("invalid");
        expect(await outcome("operator", sqlite("ssh"), { path: wrong })).toBe("invalid");
    });

    it("refuses a name that is a path or a side file", async () => {
        for (const name of ["../shop.db", "app2/new.db", "shop.db-wal", "..", "a\\b.db"]) expect(await outcome("admin", sqlite("ssh"), { name })).toBe("invalid");
    });
});

describe("links", () => {
    it("finds a saved database behind a link and through a hard link", async () => {
        await fs.symlink(at("data/app2"), at("data/link"));
        await fs.link(at("data/shop.db"), at("data/hard.db"));
        expect(await resolve("editor", sqlite("ssh"), { path: at("data/link/shop.db") })).toMatchObject({ state: "saved", database: "app2-shop.db" });
        expect(await resolve("operator", sqlite("ssh"), { name: "hard.db" })).toMatchObject({ state: "saved", database: "shop.db" });
    });

    it("does not let a link in an allowed folder lead an operator out of it", async () => {
        await fs.mkdir(at("secret"));
        await fs.symlink(at("secret/new.db"), at("data/way-out.db"));
        expect(await outcome("operator", sqlite("ssh"), { name: "way-out.db" })).toBe("denied");
        expect(await resolve("editor", sqlite("ssh"), { path: at("data/way-out.db") })).toMatchObject({ state: "new", path: at("secret/new.db") });
    });

    it("refuses a loop of links", async () => {
        await fs.symlink(at("b.db"), at("a.db"));
        await fs.symlink(at("a.db"), at("b.db"));
        expect(await outcome("admin", sqlite("ssh"), { path: at("a.db") })).toBe("invalid");
    });
});

describe("a Firebird target", () => {
    const source: FileSource = { id: "fb", tenantId: HOME, engine: "firebird", config: { databases: [{ name: "shop", path: "/fb/shop.fdb" }, { name: "crm", path: "/fb/crm.fdb" }] } };
    const firebird = (who: Who, request: { originalName?: string; name?: string; path?: string }) => outcome(who, source, { originalName: "shop", ...request });

    it.each(["operator", "operatorKey", "editorElsewhere"] as Who[])("%s restores only into saved databases", async (who) => {
        expect(await firebird(who, { name: "crm" })).toBe("saved");
        expect(await firebird(who, { path: "/fb/crm.fdb" })).toBe("saved");
        expect(await firebird(who, { name: "/fb/crm.fdb" })).toBe("saved");
        expect(await firebird(who, { path: "/fb/new.fdb" })).toBe("denied");
        expect(await firebird(who, { name: "/fb/new.fdb" })).toBe("denied");
        expect(await firebird(who, { name: "C:\\fb\\new.fdb" })).toBe("denied");
    });

    it.each(["editor", "editorKey", "admin", "adminElsewhere"] as Who[])("%s goes to any path, which nobody checked", async (who) => {
        expect(await firebird(who, { path: "/fb/new.fdb" })).toBe("unchecked");
        expect(await firebird(who, { path: "C:\\fb\\new.fdb" })).toBe("unchecked");
        expect(await firebird(who, { path: "/fb/../etc/x.fdb" })).toBe("invalid");
    });

    it("refuses a bare name, which may be an alias of the server", async () => {
        expect(await firebird("admin", { name: "employee" })).toBe("invalid");
        expect(await firebird("admin", { path: "employee" })).toBe("invalid");
        // A name that the backup brought along is no path somebody typed.
        expect(await firebird("admin", { originalName: "/etc/x.fdb", name: "/etc/x.fdb" })).toBe("invalid");
    });
});

describe("the confirmation and two databases in one file", () => {
    const target = (more: Partial<FileTarget>): FileTarget => ({ originalName: "a", state: "new", database: null, path: "/x/a.db", newFolders: [], ...more });

    it("asks only for a file the connection does not save", () => {
        expect(() => assertFileConfirmed(target({ state: "unsaved" }), false)).toThrow(/overwriteUnsavedFiles/);
        expect(() => assertFileConfirmed(target({ state: "unchecked" }), undefined)).toThrow(/overwriteUnsavedFiles/);
        expect(() => assertFileConfirmed(target({ state: "unsaved" }), true)).not.toThrow();
        expect(() => assertFileConfirmed(target({ state: "new" }), false)).not.toThrow();
        expect(() => assertFileConfirmed(target({ state: "saved", database: "a" }), false)).not.toThrow();
    });

    it("refuses two databases in one file", () => {
        expect(() => assertDistinctTargets([target({}), target({ originalName: "b" })])).toThrow(/same file/);
        expect(() => assertDistinctTargets([target({}), target({ originalName: "b", path: "/x/b.db" })])).not.toThrow();
        expect(shownTarget(target({ database: "a" }))).toBe("a");
    });
});

describe("the new file of a restore", () => {
    it("is created with its folders and taken back with them", async () => {
        const found = await inspectTargetFile(host, at("new/deep folder/it's.db"), []);
        const undo = await createTargetFile(host, found!);
        expect((await fs.stat(at("new/deep folder/it's.db"))).size).toBe(0);
        await undo(host);
        await expect(fs.stat(at("new"))).rejects.toThrow();
    });

    it("is never written over a file or a link that appeared meanwhile", async () => {
        const found = await inspectTargetFile(host, at("data/late.db"), []);
        await fs.writeFile(at("data/late.db"), "someone else");
        await expect(createTargetFile(host, found!)).rejects.toThrow(/could not be created/);
        expect(await fs.readFile(at("data/late.db"), "utf8")).toBe("someone else");
        await fs.symlink(at("elsewhere.db"), at("data/linked.db"));
        await expect(createTargetFile(host, { path: at("data/linked.db"), newFolders: [] })).rejects.toThrow();
        await expect(fs.stat(at("elsewhere.db"))).rejects.toThrow();
    });
});
