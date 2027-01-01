/**
 * The database files of a SQLite connection. A connection lists one or several files under a name
 * each (`databases`), like the three files of one app. A connection saved by an earlier version, or
 * by an API client, holds a single `path` instead, whose database is called like its file. Every
 * reader goes through this module, so both forms mean the same. A plain module without Node
 * imports, the services, the adapter and the browser read it.
 */

import { databaseNameProblem } from "@/lib/adapters/database/common/database-name";

export interface SqliteDatabase {
    name: string;
    path: string;
}

type Config = Record<string, unknown>;

/** What a connection calls a database by default, the name of its file. */
export function sqliteFileName(filePath: string): string {
    return filePath.split(/[\\/]/).pop() || "database.sqlite";
}

/** The names a file can get, in order: its own, then with the folders it is in, like `app2-data.db`, then numbered. */
function* namesOf(filePath: string): Generator<string> {
    const parts = filePath.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
    const own = sqliteFileName(filePath);
    for (let folders = 0; folders < Math.max(parts.length, 1); folders++) {
        // A leading - would read as an option, see `databaseNameProblem`.
        yield [...parts.slice(parts.length - 1 - folders, -1), own].join("-").replace(/^-+(?=.)/, "");
    }
    for (let number = 2; ; number++) yield `${own}-${number}`;
}

/**
 * The files of a form with the name of each, which the form does not ask for: the name of the file,
 * and with its folder when another file has that name already. A saved file keeps its name while the
 * file is called the same, also in another folder or beside a later file of that name, since jobs,
 * backups and databases given to customers refer to it.
 */
export function nameSqliteFiles(files: readonly SqliteDatabase[], saved: readonly SqliteDatabase[]): SqliteDatabase[] {
    const kept = files.map(({ name, path }) => {
        const before = name ? saved.find((entry) => entry.name === name) : undefined;
        return before !== undefined && sqliteFileName(before.path) === sqliteFileName(path) ? name : null;
    });
    const taken = new Set(kept.filter((name) => name !== null));
    return files.map(({ path }, index) => {
        let name = kept[index];
        if (name === null) {
            for (name of namesOf(path)) if (!taken.has(name)) break;
            taken.add(name as string);
        }
        return { name: name as string, path };
    });
}

/** The folder of a file with its last separator, empty for a bare name. */
function folderOf(filePath: string): string {
    return filePath.slice(0, filePath.length - (filePath.split(/[\\/]/).pop() ?? "").length);
}

/** A path without doubled separators and `.` or `..` parts, to tell whether two name one file. */
function plainPath(filePath: string): string {
    const parts: string[] = [];
    for (const part of filePath.split("/")) {
        if (part === "" || part === ".") continue;
        if (part === ".." && parts.length > 0) parts.pop();
        else if (part !== "..") parts.push(part);
    }
    return `${filePath.startsWith("/") ? "/" : ""}${parts.join("/")}`;
}

/** Whether the connection saves a list of files, rather than the single path of an earlier version. */
function hasList(config: Config): boolean {
    return Array.isArray(config.databases) && config.databases.length > 0;
}

/** The databases of a connection with the path of each. Empty when it names no file. */
export function sqliteDatabases(config: Config): SqliteDatabase[] {
    if (hasList(config)) {
        return (config.databases as unknown[]).filter((entry): entry is SqliteDatabase => {
            const candidate = entry as Partial<SqliteDatabase> | null;
            return typeof candidate?.name === "string" && typeof candidate.path === "string" && candidate.path.trim() !== "";
        });
    }
    const single = config.path;
    return typeof single === "string" && single.trim() !== "" ? [{ name: sqliteFileName(single), path: single }] : [];
}

/** Every path a config names, in whichever form, for a check that must not miss one. */
export function sqlitePaths(config: Config): string[] {
    const listed = Array.isArray(config.databases) ? config.databases.map((entry) => (entry as Partial<SqliteDatabase> | null)?.path) : [];
    return [...new Set([config.path, ...listed])].filter((value): value is string => typeof value === "string" && value.trim() !== "");
}

/**
 * What the schema alone cannot say about the files of a config: that it names one at all, in one
 * form, and no name or file twice. Null when it fits.
 */
export function sqliteFilesProblem(config: Config): string | null {
    const single = typeof config.path === "string" && config.path.trim() !== "";
    if (!hasList(config)) return single ? null : "At least one database file is required";
    if (single) return "Name the files either in databases or in path, not in both";
    const names = new Set<string>();
    const paths = new Set<string>();
    for (const entry of sqliteDatabases(config)) {
        const problem = databaseNameProblem(entry.name);
        if (problem) return problem;
        if (names.has(entry.name)) return `The name ${entry.name} is used twice`;
        const file = plainPath(entry.path);
        if (paths.has(file)) return `The file ${entry.path} is listed twice`;
        names.add(entry.name);
        paths.add(file);
    }
    return null;
}

/**
 * The file of a database of the connection. A connection with a single path has one database,
 * whatever it is called, since a job of an earlier version may hold another name for it.
 */
export function sqlitePathOf(config: Config, name: string): string {
    const databases = sqliteDatabases(config);
    if (!hasList(config) && databases.length === 1) return databases[0].path;
    const found = databases.find((entry) => entry.name === name);
    if (!found) {
        const known = databases.map((entry) => entry.name).join(", ") || "none";
        throw new Error(`This SQLite connection has no database called ${name}. It has: ${known}.`);
    }
    return found.path;
}

/** Files SQLite keeps beside a database, which a restore must never write a database into. */
const SIDE_FILE = /-(wal|shm|journal)$/;

/**
 * The file a restore writes into. The name of a database of the connection is its file. Any other
 * name becomes a new file of that name, beside the database the backup came from when the
 * connection still has it, else beside its first one. A name that is no plain file name is refused,
 * since it would place the file where the connection was never set up to write, and so is the file
 * of another database, which only its own name reaches.
 */
export function sqliteTargetPath(config: Config, targetName: string, originalName?: string): string {
    const databases = sqliteDatabases(config);
    if (databases.length === 0) throw new Error("This SQLite connection names no database file.");
    const known = databases.find((entry) => entry.name === targetName);
    if (known) return known.path;
    if (/[/\\]/.test(targetName) || ["", ".", ".."].includes(targetName)) {
        throw new Error(`Invalid SQLite target name '${targetName}': expected a file name without a directory`);
    }
    if (SIDE_FILE.test(targetName)) {
        throw new Error(`Invalid SQLite target name '${targetName}': SQLite keeps files of its own under names with this ending`);
    }
    const beside = databases.find((entry) => entry.name === originalName) ?? databases[0];
    const target = `${folderOf(beside.path)}${targetName}`;
    const taken = databases.find((entry) => plainPath(entry.path) === plainPath(target));
    if (taken) throw new Error(`${target} is the file of the database ${taken.name}. Restore into ${taken.name} to overwrite it.`);
    return target;
}

/**
 * The databases of the connection a restore target may reach: the one of that name, and every one
 * whose file is called like the target. Whatever guards a database by its name, like the databases
 * of customers, compares these too. Empty for a target that is no database of the connection.
 */
export function sqliteDatabasesOfTarget(databases: readonly SqliteDatabase[], target: string): string[] {
    return databases.filter((entry) => entry.name === target || sqliteFileName(entry.path) === target).map((entry) => entry.name);
}

/** A path as the argument of a sqlite3 dot command, which splits its line at spaces and reads quotes. */
export function dotArgument(filePath: string): string {
    if (/^[\w./:@%+,=-]+$/.test(filePath)) return filePath;
    return `"${filePath.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
