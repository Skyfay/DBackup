import { describe, expect, it } from "vitest";

import { assertConfigFitsSchema, configSchemaProblems } from "@/lib/adapters/config-check";
import { connectionAddress } from "@/lib/adapters/connection-summary";
import { nameSqliteFiles,
    dotArgument, sqliteDatabases, sqliteDatabasesOfTarget, sqlitePathOf, sqlitePaths, sqliteTargetPath,
} from "@/lib/adapters/database/sqlite/databases";

const single = { mode: "local", path: "/data/app.sqlite" };
const several = {
    mode: "local",
    databases: [
        { name: "store.db", path: "/var/lib/netbird/store.db" },
        { name: "Events", path: "/srv/events/events.db" },
    ],
};

describe("the databases of a SQLite connection", () => {
    it("reads a single path as one database called like its file", () => {
        expect(sqliteDatabases(single)).toEqual([{ name: "app.sqlite", path: "/data/app.sqlite" }]);
        expect(sqliteDatabases(several)).toEqual(several.databases);
        expect(sqliteDatabases({ mode: "local" })).toEqual([]);
    });

    it("names every path of a config for a check, whichever form holds it", () => {
        expect(sqlitePaths({ ...several, path: "/app/data/dbackup.db" })).toEqual([
            "/app/data/dbackup.db", "/var/lib/netbird/store.db", "/srv/events/events.db",
        ]);
    });

    it("finds the file of a database, and refuses a name the connection does not have", () => {
        expect(sqlitePathOf(several, "Events")).toBe("/srv/events/events.db");
        expect(() => sqlitePathOf(several, "events.db")).toThrow(/no database called events.db/);
        // A connection with a single path has one database, whatever an older job calls it.
        expect(sqlitePathOf(single, "renamed.sqlite")).toBe("/data/app.sqlite");
    });

    it("shows the first file and how many more there are", () => {
        expect(connectionAddress("sqlite", JSON.stringify(single))).toBe("/data/app.sqlite");
        expect(connectionAddress("sqlite", JSON.stringify(several))).toBe("/var/lib/netbird/store.db and 1 more");
    });
});

describe("the file a SQLite restore writes into", () => {
    it("is the file of the database of that name", () => {
        expect(sqliteTargetPath(single, "app.sqlite", "app.sqlite")).toBe("/data/app.sqlite");
        expect(sqliteTargetPath(several, "Events", "store.db")).toBe("/srv/events/events.db");
    });

    it("is a new file beside the original for any other name, never the configured one", () => {
        expect(sqliteTargetPath(single, "app-copy.sqlite", "app.sqlite")).toBe("/data/app-copy.sqlite");
        expect(sqliteTargetPath(several, "copy.db", "Events")).toBe("/srv/events/copy.db");
        expect(sqliteTargetPath(several, "copy.db", "unknown.db")).toBe("/var/lib/netbird/copy.db");
        // A backup of another file keeps its own name here, as the restore page says.
        expect(sqliteTargetPath(single, "other.sqlite", "other.sqlite")).toBe("/data/other.sqlite");
    });

    it("refuses a name that leaves the folder, a side file of SQLite and the file of another database", () => {
        for (const name of ["../etc/app.sqlite", "..", "a\\b.db", ""]) expect(() => sqliteTargetPath(single, name)).toThrow(/without a directory/);
        for (const name of ["app.sqlite-wal", "app.sqlite-shm", "app.sqlite-journal"]) expect(() => sqliteTargetPath(single, name)).toThrow(/files of its own/);
        expect(() => sqliteTargetPath(several, "events.db", "Events")).toThrow(/file of the database Events/);
    });

    it("counts as every database whose file is called like it", () => {
        expect(sqliteDatabasesOfTarget(several.databases, "events.db")).toEqual(["Events"]);
        expect(sqliteDatabasesOfTarget(several.databases, "store.db")).toEqual(["store.db"]);
        expect(sqliteDatabasesOfTarget(several.databases, "new.db")).toEqual([]);
    });

    it("quotes a path with a space for a dot command, which splits at it", () => {
        expect(dotArgument("/data/app.sqlite")).toBe("/data/app.sqlite");
        expect(dotArgument("/data/my app.sqlite")).toBe('"/data/my app.sqlite"');
    });
});

describe("the check of a SQLite config on save", () => {
    it("takes a single path and a list", () => {
        expect(configSchemaProblems("sqlite", single)).toEqual([]);
        expect(configSchemaProblems("sqlite", several)).toEqual([]);
    });

    it.each([
        ["no file", { mode: "local" }, /At least one database file/],
        ["an empty list", { mode: "local", databases: [] }, /At least one database file/],
        ["both forms", { ...several, path: "/data/app.sqlite" }, /not in both/],
        ["a name twice", { mode: "local", databases: [{ name: "a", path: "/a.db" }, { name: "a", path: "/b.db" }] }, /used twice/],
        ["a file twice", { mode: "local", databases: [{ name: "a", path: "/x/a.db" }, { name: "b", path: "/x//./a.db" }] }, /listed twice/],
        ["a name read as an option", { mode: "local", databases: [{ name: "-a", path: "/a.db" }] }, /starts with -/],
        ["an entry without a name", { mode: "local", databases: [{ name: " ", path: "/a.db" }] }, /Name is required/],
    ])("refuses %s", (_case, config, message) => {
        expect(() => assertConfigFitsSchema("sqlite", config)).toThrow(message);
    });
});

describe("the names of files the form does not ask for", () => {
    const named = (paths: string[], saved: { name: string; path: string }[] = []) =>
        nameSqliteFiles(paths.map((path) => ({ name: "", path })), saved).map((file) => file.name);

    it("takes the file name, and the folder as well when another file has that name", () => {
        expect(named(["/var/lib/netbird/store.db", "/var/lib/netbird/idp.db"])).toEqual(["store.db", "idp.db"]);
        expect(named(["/srv/app1/data.db", "/srv/app2/data.db", "/opt/app2/data.db"])).toEqual(["data.db", "app2-data.db", "opt-app2-data.db"]);
        expect(named(["/data.db", "/data.db"])).toEqual(["data.db", "data.db-2"]);
        expect(named(["/data/-a.db"])).toEqual(["a.db"]);
    });

    it("keeps the name of a saved file beside a later one and in another folder, not under another file name", () => {
        const saved = [{ name: "data.db", path: "/srv/app1/data.db" }, { name: "Events", path: "/srv/events.db" }];
        const files = (...rows: [string, string][]) => nameSqliteFiles(rows.map(([name, path]) => ({ name, path })), saved).map((file) => file.name);
        expect(files(["", "/srv/app0/data.db"], ["data.db", "/srv/app1/data.db"])).toEqual(["app0-data.db", "data.db"]);
        expect(files(["data.db", "/mnt/new/data.db"], ["Events", "/mnt/new/events.db"])).toEqual(["data.db", "Events"]);
        expect(files(["data.db", "/srv/app1/main.db"])).toEqual(["main.db"]);
    });
});
