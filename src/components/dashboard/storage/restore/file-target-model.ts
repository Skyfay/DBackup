/**
 * The restore of SQLite and Firebird on the restore page, whose databases are files: which path each
 * one goes to, what the server says lies there, and the lines under the field. The rules themselves
 * are on the server, see `src/services/restore/file-targets.ts`. Plain functions without React.
 */

import { folderOf, plainPath } from "@/lib/adapters/database/sqlite/databases";
import { splitPath, targetPathProblem, type FileEngine } from "@/lib/core/restore-target-path";
import type { CheckedFileTarget } from "@/services/restore/file-target-check";
import { copyName, plural, type CustomerHolders, type DbChoice, type DbOutcome, type DbRow, type ServerDatabase } from "./restore-model";

/**
 * What lies at the path of a database: a database the connection saves, nothing yet, a file the
 * connection does not save, a Firebird path nobody can look at, or a path the restore refuses.
 */
export type FileKind = "saved" | "new" | "unsaved" | "unchecked" | "refused" | "checking";

export interface FileState {
    path: string;
    kind: FileKind;
    /** The database of the connection at this path, null for any other file. */
    database: string | null;
    /** Why the restore refuses it. */
    problem?: string;
    /** The folders the restore creates, the deepest last. */
    newFolders: string[];
    /** Bytes of a file there that the connection does not save. */
    size: number | null;
    /** Other connections that back up this file. */
    usedBy: string[];
}

/** What the server said about one database, and the path it was asked about. */
export interface FileAnswer {
    path: string;
    check: CheckedFileTarget;
}

export const PATH_NOT_CHECKED = "The path could not be checked. Try another one, or look into the log of DBackup.";

/** The saved database at a path, as far as the two read the same. Links are only known to the server. */
export function savedAt(path: string, databases: ServerDatabase[]): ServerDatabase | undefined {
    return databases.find((database) => database.path !== undefined && (database.path === path || (path.startsWith("/") && plainPath(database.path) === plainPath(path))));
}

/**
 * Where a database goes as long as nobody changed it: the file of the database of its name. A SQLite
 * database the connection does not save goes beside its first one, a Firebird one has no path yet.
 */
export function ownPath(name: string, databases: ServerDatabase[], engine: FileEngine): string {
    const own = databases.find((database) => database.name === name)?.path;
    if (own) return own;
    const first = databases.find((database) => database.path)?.path;
    return engine === "sqlite" && first ? `${folderOf(first)}${name}` : "";
}

/** A free path for a copy beside a database, like /data/shop_restored.db. */
export function copyPath(path: string, taken: ReadonlySet<string>): string {
    const { folder, file } = splitPath(path);
    const names = [...taken].filter((entry) => splitPath(entry).folder === folder).map((entry) => splitPath(entry).file);
    return `${folder}${copyName(file, new Set(names), true)}`;
}

/** What is known about the path of a choice right now. */
export function fileStateOf(choice: DbChoice, databases: ServerDatabase[], engine: FileEngine, answer: FileAnswer | undefined, failed: boolean): FileState {
    const path = choice.path ?? "";
    const state = (kind: FileKind, more: Partial<FileState> = {}): FileState => ({ path, kind, database: null, newFolders: [], size: null, usedBy: [], ...more });
    const check = answer?.path === path ? answer.check : undefined;
    if (check) {
        if ("problem" in check) return state("refused", { problem: check.problem });
        return state(check.state, { database: check.database, newFolders: check.newFolders, size: check.size, usedBy: check.usedBy });
    }
    const saved = savedAt(path, databases);
    if (saved) return state("saved", { database: saved.name });
    const problem = targetPathProblem(engine, path);
    if (problem) return state("refused", { problem });
    return failed ? state("refused", { problem: PATH_NOT_CHECKED }) : state("checking");
}

const OUTCOME: Record<FileKind, DbOutcome> = { saved: "overwrite", unsaved: "overwrite", new: "new", unchecked: "unverified", refused: "refused", checking: "checking" };

/** What a target is called on the page and for the databases of customers: its name when the connection saves it, else its path. */
export const nameOfFile = (state: FileState): string => state.database ?? state.path;

/** The rows of the list for databases that are files: every database of the backup, then the ones only the connection has. */
export function buildFileRows(choices: DbChoice[], databases: ServerDatabase[], sizes: Map<string, number>, states: ReadonlyMap<string, FileState>, holders: CustomerHolders = new Map()): DbRow[] {
    const customerOf = (name: string): { customer?: string | null } => (holders.has(name) ? { customer: holders.get(name) ?? null } : {});
    const rows = choices.flatMap<DbRow>((choice) => {
        const file = states.get(choice.id);
        if (!file) return [];
        const target = nameOfFile(file);
        return [{
            id: choice.id, source: choice.name, size: sizes.get(choice.name) ?? null, picked: choice.selected, target,
            outcome: choice.selected ? OUTCOME[file.kind] : "out", file,
            thereSize: file.database !== null ? databases.find((database) => database.name === file.database)?.sizeInBytes ?? null : file.size,
            ...customerOf(target),
        }];
    });
    const touched = new Set(rows.filter((row) => row.picked).map((row) => row.target));
    const staying = databases
        .filter((database) => !touched.has(database.name))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map<DbRow>((database) => ({
            id: `there:${database.name}`, source: null, size: null, picked: false, target: database.name, outcome: "stays",
            thereSize: database.sizeInBytes ?? null, ...customerOf(database.name),
        }));
    return [...rows, ...staying];
}

export interface FileNote {
    tone: "muted" | "warning" | "destructive";
    text: string;
}

export const FIREBIRD_UNCHECKED = "If there is already a database at this path, it is replaced. Firebird does not tell DBackup beforehand.";

/** The line for a file that is there and that the connection does not save. */
export function unsavedNote(path: string, usedBy: string[]): string {
    const name = splitPath(path).file;
    return usedBy.length > 0
        ? `${name} is replaced. The connection ${usedBy.join(", ")} backs it up.`
        : `${name} is replaced. It is not part of this connection, so there is no backup of it here.`;
}

/** The lines under the field of a row: why a path is refused, what is created, and what is lost or stays. */
export function fileNotes(row: DbRow, rows: DbRow[], databases: ServerDatabase[]): FileNote[] {
    const file = row.file;
    if (!file || !row.picked || row.source === null || file.kind === "checking") return [];
    if (file.kind === "refused") return [{ tone: "destructive", text: file.problem ?? PATH_NOT_CHECKED }];
    if (file.kind === "unchecked") return [{ tone: "warning", text: FIREBIRD_UNCHECKED }];
    if (file.kind === "unsaved") return [{ tone: "warning", text: unsavedNote(file.path, file.usedBy) }];

    const notes: FileNote[] = [];
    const name = splitPath(file.path).file;
    if (file.newFolders.length > 0) {
        notes.push({ tone: "muted", text: `The folder ${file.newFolders[file.newFolders.length - 1]} is created.` });
    } else if (row.target !== row.source && rows.some((entry) => entry.source === null && entry.target === row.source)) {
        // The database it came from, when this restore leaves it alone.
        notes.push({ tone: "muted", text: `${row.source} stays as it is.` });
    } else if (file.kind === "saved" && file.database !== name) {
        // Two files of one name in two folders, like shop.db and app2/shop.db.
        const twins = databases.filter((database) => database.path && database.name !== file.database && splitPath(database.path).file === name);
        const folder = splitPath(splitPath(file.path).folder.replace(/[\\/]$/, "")).file;
        if (twins.length > 0 && folder) {
            notes.push({ tone: "muted", text: `The ${name} in the folder ${folder}. ${twins.length === 1 ? `The other ${name} is` : "The others are"} not touched.` });
        }
    }
    if (file.usedBy.length > 0) notes.push({ tone: "muted", text: `The connection ${file.usedBy.join(", ")} backs up this path.` });
    return notes;
}

/** The sentence of the bar for files, like "2 databases are overwritten, 1 is new". */
export function fileSentence(rows: DbRow[]): string {
    const picked = rows.filter((row) => row.picked && row.source !== null);
    if (picked.length === 0) return "No database is picked";
    const count = (outcome: DbOutcome) => picked.filter((row) => row.outcome === outcome).length;
    const parts: string[] = [];
    const say = (number: number, what: string) => {
        if (number > 0) parts.push(`${parts.length === 0 ? plural(number, "database") : number} ${number === 1 ? "is" : "are"} ${what}`);
    };
    say(count("overwrite"), "overwritten");
    say(count("new"), "new");
    const unchecked = count("unverified");
    if (unchecked > 0) parts.push(`${plural(unchecked, "path")} ${unchecked === 1 ? "is" : "are"} not checked`);
    return parts.join(", ");
}

/** Why the restore waits for a path, or null when every one is fine. */
export function fileBlocker(rows: DbRow[]): string | null {
    const picked = rows.filter((row) => row.picked && row.source !== null);
    const refused = picked.find((row) => row.outcome === "refused");
    if (refused) return `Change the path of ${refused.source} or leave it out`;
    return picked.some((row) => row.outcome === "checking") ? "Looking at where the databases go" : null;
}

/** The new files a restore writes, which the page offers to add to the connection. */
export function newPaths(rows: DbRow[]): string[] {
    return rows.flatMap((row) => (row.picked && row.file && (row.file.kind === "new" || row.file.kind === "unchecked") ? [row.file.path] : []));
}

/** Whether a restore may replace a file the connection does not save, which the request has to confirm. */
export function replacesUnsaved(rows: DbRow[]): boolean {
    return rows.some((row) => row.picked && (row.file?.kind === "unsaved" || row.file?.kind === "unchecked"));
}
