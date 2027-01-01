import { describe, expect, it } from "vitest";
import {
    buildFileRows,
    copyPath,
    fileBlocker,
    fileNotes,
    fileSentence,
    fileStateOf,
    ownPath,
    replacesUnsaved,
    newPaths,
    PATH_NOT_CHECKED,
    type FileAnswer,
    type FileState,
} from "@/components/dashboard/storage/restore/file-target-model";
import type { DbChoice } from "@/components/dashboard/storage/restore/restore-model";
import { mappingOf } from "@/components/dashboard/storage/restore/use-restore-start";

const SAVED = [
    { name: "shop.db", path: "/data/sqlite/shop.db", sizeInBytes: 64 },
    { name: "app2-shop.db", path: "/data/sqlite/app2/shop.db", sizeInBytes: 20 },
    { name: "notes.db", path: "/data/sqlite/notes.db", sizeInBytes: 72 },
];
const ALIASES = [{ name: "shop", path: "/firebird/data/shop.fdb", sizeInBytes: 5 }, { name: "crm", path: "/firebird/data/crm.fdb" }];
const choice = (name: string, path?: string, more: Partial<DbChoice> = {}): DbChoice => ({ id: name, name, targetName: name, selected: true, path: path ?? ownPath(name, SAVED, "sqlite"), ...more });
const answer = (path: string, check: Partial<Extract<FileAnswer["check"], { state: string }>>): FileAnswer => ({
    path, check: { originalName: "x", state: "new", path, database: null, newFolders: [], size: null, usedBy: [], ...check },
});
const rowsOf = (choices: DbChoice[], answers: Record<string, FileAnswer> = {}) =>
    buildFileRows(choices, SAVED, new Map(), new Map<string, FileState>(choices.map((entry) => [entry.id, fileStateOf(entry, SAVED, "sqlite", answers[entry.name], false)])));

describe("the path of a database that is a file", () => {
    it("starts at the file of its name, else beside the first one, and nowhere for Firebird", () => {
        expect(ownPath("app2-shop.db", SAVED, "sqlite")).toBe("/data/sqlite/app2/shop.db");
        expect(ownPath("other.db", SAVED, "sqlite")).toBe("/data/sqlite/other.db");
        expect(ownPath("crm", ALIASES, "firebird")).toBe("/firebird/data/crm.fdb");
        expect(ownPath("other", ALIASES, "firebird")).toBe("");
    });

    it("finds a free path for a copy in the folder of the database", () => {
        expect(copyPath("/data/sqlite/app2/shop.db", new Set(["/data/sqlite/shop_restored.db"]))).toBe("/data/sqlite/app2/shop_restored.db");
        expect(copyPath("/data/shop.db", new Set(["/data/shop_restored.db"]))).toBe("/data/shop_restored_2.db");
        expect(copyPath("C:\\data\\shop.fdb", new Set())).toBe("C:\\data\\shop_restored.fdb");
    });

    it("waits for the server unless the path is a saved one or cannot be one", () => {
        const state = (path: string, given?: FileAnswer, failed = false) => fileStateOf(choice("shop.db", path), SAVED, "sqlite", given, failed);
        expect(state("/data/sqlite//app2/shop.db")).toMatchObject({ kind: "saved", database: "app2-shop.db" });
        expect(state("/srv/shop.db").kind).toBe("checking");
        expect(state("/srv/shop.db", undefined, true)).toMatchObject({ kind: "refused", problem: PATH_NOT_CHECKED });
        expect(state("/srv/").problem).toMatch(/name of the file/);
        // An answer about the path before the last key press says nothing about this one.
        expect(state("/srv/shop2.db", answer("/srv/shop.db", {})).kind).toBe("checking");
        expect(state("/srv/shop.db", answer("/srv/shop.db", {})).kind).toBe("new");
        // A link the page cannot see.
        expect(state("/link/shop.db", answer("/link/shop.db", { state: "saved", database: "shop.db" }))).toMatchObject({ kind: "saved", database: "shop.db" });
    });
});

describe("the rows of databases that are files", () => {
    it("says what happens to each and what stays", () => {
        const rows = rowsOf([choice("shop.db"), choice("app2-shop.db", "/srv/app2/shop.db"), choice("notes.db", "/data/sqlite/orders.db")], {
            "app2-shop.db": answer("/srv/app2/shop.db", { newFolders: ["/srv", "/srv/app2"] }),
            "notes.db": answer("/data/sqlite/orders.db", { state: "unsaved", size: 48 }),
        });

        expect(rows.map((row) => [row.source, row.target, row.outcome, row.thereSize])).toEqual([
            ["shop.db", "shop.db", "overwrite", 64],
            ["app2-shop.db", "/srv/app2/shop.db", "new", null],
            ["notes.db", "/data/sqlite/orders.db", "overwrite", 48],
            [null, "app2-shop.db", "stays", 20],
            [null, "notes.db", "stays", 72],
        ]);
        expect(rows.slice(0, 3).map((row) => fileNotes(row, rows, SAVED).map((note) => note.text))).toEqual([
            [],
            ["The folder /srv/app2 is created."],
            ["orders.db is replaced. It is not part of this connection, so there is no backup of it here."],
        ]);
        expect(fileSentence(rows)).toBe("2 databases are overwritten, 1 is new");
        expect(newPaths(rows)).toEqual(["/srv/app2/shop.db"]);
        expect(replacesUnsaved(rows)).toBe(true);
        expect(fileBlocker(rows)).toBeNull();
    });

    it("tells two files of one name in two folders apart", () => {
        const rows = rowsOf([choice("shop.db"), choice("app2-shop.db")]);
        expect(fileNotes(rows[0], rows, SAVED)).toEqual([]);
        expect(fileNotes(rows[1], rows, SAVED)[0].text).toBe("The shop.db in the folder app2. The other shop.db is not touched.");
    });

    it("names another connection that backs up the file", () => {
        const rows = rowsOf([choice("notes.db", "/data/orders.db")], { "notes.db": answer("/data/orders.db", { state: "unsaved", usedBy: ["Orders"] }) });
        expect(fileNotes(rows[0], rows, SAVED)[0].text).toBe("orders.db is replaced. The connection Orders backs it up.");
    });

    it("holds the restore back while a path is refused or still checked", () => {
        const refused: FileAnswer = { path: "/data/sqlite/orders.db", check: { originalName: "notes.db", problem: "No", taken: true } };
        const rows = rowsOf([choice("notes.db", "/data/sqlite/orders.db")], { "notes.db": refused });
        expect(rows[0].outcome).toBe("refused");
        expect(fileBlocker(rows)).toBe("Change the path of notes.db or leave it out");
        expect(fileBlocker(rowsOf([choice("notes.db", "/srv/x.db")]))).toMatch(/Looking/);
        // A database left out holds nothing back.
        expect(fileBlocker(rowsOf([choice("notes.db", "/srv/x.db", { selected: false })]))).toBeNull();
    });

    it("counts a Firebird path nobody can look at", () => {
        const entry = choice("crm", "/firebird/restore/crm.fdb");
        const state = fileStateOf(entry, ALIASES, "firebird", answer("/firebird/restore/crm.fdb", { state: "unchecked" }), false);
        const rows = buildFileRows([entry], ALIASES, new Map(), new Map([["crm", state]]));
        expect(rows[0].outcome).toBe("unverified");
        expect(fileSentence(rows)).toBe("1 path is not checked");
        expect(fileNotes(rows[0], rows, ALIASES)[0].tone).toBe("warning");
    });
});

describe("the request", () => {
    it("sends a saved database by its name and everything else by its path", () => {
        const choices = [choice("shop.db"), choice("notes.db", "/srv/notes.db"), choice("app2-shop.db", "/srv/a.db", { selected: false })];
        const rows = rowsOf(choices);
        expect(choices.map((entry, index) => mappingOf(entry, rows[index]))).toEqual([
            { originalName: "shop.db", targetName: "shop.db", selected: true },
            { originalName: "notes.db", targetPath: "/srv/notes.db", selected: true },
            { originalName: "app2-shop.db", targetName: "app2-shop.db", selected: false },
        ]);
        expect(mappingOf({ id: "a", name: "a", targetName: "b", selected: true }, undefined)).toEqual({ originalName: "a", targetName: "b", selected: true });
    });
});
