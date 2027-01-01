/**
 * The form of a path a restore writes a database file into, for SQLite and Firebird, whose target is
 * a file. What the file is and who may write it is decided in
 * `src/services/restore/file-targets.ts`. A plain module, the services and the restore page read it.
 */

/** The engines whose restore writes into a file that a path names. */
export type FileEngine = "sqlite" | "firebird";

export function isFileEngine(adapterId: string): adapterId is FileEngine {
    return adapterId === "sqlite" || adapterId === "firebird";
}

/** Files SQLite keeps beside a database, which a restore must never write a database into. */
export const SQLITE_SIDE_FILE = /-(wal|shm|journal)$/;

const WINDOWS_ROOT = /^[a-zA-Z]:[\\/]/;
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Whether a Firebird target is meant as a path and not as the name of a saved database. */
export function looksLikePath(value: string): boolean {
    return /[\\/]/.test(value) || /^[a-zA-Z]:/.test(value);
}

/**
 * Why a path cannot be the target of a restore, null when its form is fine. A path is absolute and
 * says plainly where it leads, so a `..` is refused instead of resolved. A Firebird server may run on
 * Windows, and a bare name would be an alias of the server itself, which DBackup cannot check.
 */
export function targetPathProblem(engine: FileEngine, value: string): string | null {
    if (value.trim() === "") return "Enter the path of the file.";
    if (CONTROL.test(value)) return "The path holds a character that is not allowed.";
    const windows = engine === "firebird" && WINDOWS_ROOT.test(value);
    if (!windows && !value.startsWith("/")) {
        return engine === "firebird" ? "Enter a whole path, like /data/shop.fdb or C:\\data\\shop.fdb." : "Enter a whole path that starts with /.";
    }
    const parts = value.split(windows ? /[\\/]/ : "/");
    if (parts.some((part) => part === "." || part === "..")) return "The path cannot hold . or .. as a folder.";
    const file = parts[parts.length - 1];
    if (file === "") return "The path ends with a folder. Add the name of the file.";
    if (engine === "sqlite" && SQLITE_SIDE_FILE.test(file)) return "SQLite keeps files of its own under names that end in -wal, -shm or -journal. Pick another name.";
    return null;
}

/** A path cut into its folder with the last separator, and its file name. */
export function splitPath(value: string): { folder: string; file: string } {
    const file = value.split(/[\\/]/).pop() ?? "";
    return { folder: value.slice(0, value.length - file.length), file };
}
