/**
 * The restore page: which database goes where and what happens to it, the groups of the lines
 * view and the sentences of the bar. Plain functions without React, so the rules can be tested.
 */

import { sqliteTargetPath } from "@/lib/adapters/database/sqlite/databases";
import type { ArchiveTreeSelection } from "@/components/dashboard/storage/archive-tree-selection";

/** A database of the backup and the name it gets on the server it is restored into. */
export interface DbChoice {
    id: string;
    name: string;
    targetName: string;
    selected: boolean;
}

/** A database the server has right now, from its statistics. */
export interface ServerDatabase {
    name: string;
    sizeInBytes?: number;
    tableCount?: number;
    /** Firebird and SQLite only: the file of the database. */
    path?: string;
}

/**
 * What a restore does to a database. `unverified` is a target DBackup cannot look into, like a
 * Firebird path, `stays` one only the server has, which the restore leaves as it is.
 */
export type DbOutcome = "overwrite" | "new" | "unverified" | "out" | "stays";

export interface DbRow {
    id: string;
    /** Its name in the backup, null for a database only the server has. */
    source: string | null;
    /** Bytes in the backup, when the backup says. */
    size: number | null;
    picked: boolean;
    /** Its name on the server afterwards. */
    target: string;
    outcome: DbOutcome;
    /** SQLite only: the file it is written into, or why it cannot be. */
    file?: { path: string } | { problem: string };
    /** Bytes of the database of that name on the server now. */
    thereSize: number | null;
    /**
     * The customer who holds the database of its name on a shared server now, null for whoever
     * may not see who. Left out for a database no customer holds.
     */
    customer?: string | null;
}

/** What the restore page knows of the databases customers hold on the server: the name of each, null for a customer not named to the viewer. */
export type CustomerHolders = ReadonlyMap<string, string | null>;

const holderName = (holders: CustomerHolders, name: string): { customer?: string | null } =>
    holders.has(name) ? { customer: holders.get(name) ?? null } : {};

/** What the page says of the databases among the rows a customer holds, null for none: "Acme holds it", "2 of them are held by Acme, Globex". */
export function customerNote(rows: DbRow[]): string | null {
    const held = rows.filter((row) => row.customer !== undefined);
    if (held.length === 0) return null;
    const named = [...new Set(held.map((row) => row.customer).filter((name): name is string => !!name))].sort((a, b) => a.localeCompare(b));
    if (rows.length === 1) return named.length > 0 ? `${named[0]} holds it` : "A customer holds it";
    const who = held.every((row) => row.customer) ? named.join(", ") : "customers";
    return `${held.length} of them ${held.length === 1 ? "is" : "are"} held by ${who}`;
}

/** The customers among the rows, by name, for whoever may see them, else none. */
export function customerNames(rows: DbRow[]): string[] {
    return [...new Set(rows.map((row) => row.customer).filter((name): name is string => !!name))].sort((a, b) => a.localeCompare(b));
}

/** The databases a restore writes over that customers hold now, which the confirmation asks about. */
export function customerOverwrites(rows: DbRow[]): DbRow[] {
    return rows.filter((row) => row.picked && row.source !== null && row.customer !== undefined);
}

/** The rows of the list: every database of the backup, then the ones only the server has. */
export function buildDbRows(choices: DbChoice[], server: ServerDatabase[], sizes: Map<string, number>, unverified: boolean, holders: CustomerHolders = new Map()): DbRow[] {
    const byName = new Map(server.map((database) => [database.name, database]));
    const rows: DbRow[] = choices.map((choice) => {
        const there = byName.get(choice.targetName);
        const outcome: DbOutcome = !choice.selected ? "out" : unverified ? "unverified" : there ? "overwrite" : "new";
        return {
            id: choice.id,
            source: choice.name,
            size: sizes.get(choice.name) ?? null,
            picked: choice.selected,
            target: choice.targetName,
            outcome,
            thereSize: there?.sizeInBytes ?? null,
            ...holderName(holders, choice.targetName),
        };
    });
    const touched = new Set(choices.filter((choice) => choice.selected).map((choice) => choice.targetName));
    const staying = server
        .filter((database) => !touched.has(database.name))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map<DbRow>((database) => ({
            id: `there:${database.name}`,
            source: null,
            size: null,
            picked: false,
            target: database.name,
            outcome: "stays",
            thereSize: database.sizeInBytes ?? null,
            ...holderName(holders, database.name),
        }));
    return [...rows, ...staying];
}

export type DbFilter = "all" | "overwrite" | "new" | "stays" | "out";

export function matchesFilter(row: DbRow, filter: DbFilter): boolean {
    if (filter === "all") return true;
    if (filter === "new") return row.outcome === "new" || row.outcome === "unverified";
    return row.outcome === filter;
}

export function filterCounts(rows: DbRow[]): Record<DbFilter, number> {
    const counts: Record<DbFilter, number> = { all: rows.length, overwrite: 0, new: 0, stays: 0, out: 0 };
    for (const row of rows) {
        for (const filter of ["overwrite", "new", "stays", "out"] as const) {
            if (matchesFilter(row, filter)) counts[filter]++;
        }
    }
    return counts;
}

/**
 * The groups of the lines view. Databases that do the same under their own names share one line,
 * a database under another name gets a line of its own, and the ones left out share a row.
 */
export interface LineGroup {
    key: string;
    outcome: DbOutcome;
    rows: DbRow[];
    /** Restored under another name than it has in the backup. */
    renamed: boolean;
}

export function lineGroups(rows: DbRow[]): LineGroup[] {
    const fromBackup = rows.filter((row) => row.source !== null);
    const groups: LineGroup[] = [];
    for (const outcome of ["overwrite", "new", "unverified"] as const) {
        const same = fromBackup.filter((row) => row.picked && row.outcome === outcome && row.target === row.source);
        if (same.length > 0) groups.push({ key: `same:${outcome}`, outcome, rows: same, renamed: false });
    }
    for (const row of fromBackup.filter((entry) => entry.picked && entry.target !== entry.source)) {
        groups.push({ key: `renamed:${row.id}`, outcome: row.outcome, rows: [row], renamed: true });
    }
    const out = fromBackup.filter((row) => !row.picked);
    if (out.length > 0) groups.push({ key: "out", outcome: "out", rows: out, renamed: false });
    return groups;
}

/** The rows of a restore into SQLite with the file each one goes into, by the rule of the adapter. */
export function withSqliteFiles(rows: DbRow[], server: ServerDatabase[]): DbRow[] {
    const databases = server.flatMap(({ name, path }) => (path ? [{ name, path }] : []));
    if (databases.length === 0) return rows;
    return rows.map((row) => {
        try {
            return { ...row, file: { path: sqliteTargetPath({ databases }, row.target, row.source ?? undefined) } };
        } catch (error) {
            return { ...row, file: { problem: error instanceof Error ? error.message : "This name cannot be used." } };
        }
    });
}

/**
 * A free name for a copy beside a database: shop becomes shop_restored, then shop_restored_2. The
 * name of a file keeps its ending, so store.db becomes store_restored.db.
 */
export function copyName(name: string, taken: Set<string>, isFile = false): string {
    const ending = isFile ? (/.(\.[^.]+)$/.exec(name)?.[1] ?? "") : "";
    const base = `${name.slice(0, name.length - ending.length)}_restored`;
    if (!taken.has(base + ending)) return base + ending;
    for (let index = 2; ; index++) {
        const candidate = `${base}_${index}${ending}`;
        if (!taken.has(candidate)) return candidate;
    }
}

function plural(count: number, noun: string): string {
    return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** A few rows by name, like "shop and billing", or null when there are too many to name. */
function listed(rows: DbRow[], describe: (row: DbRow) => string): string | null {
    return rows.length <= 2 ? rows.map(describe).join(" and ") : null;
}

/** The sentence of the bar for the databases, like "shop is overwritten, billing comes back as billing_restored". */
export function databaseSentence(rows: DbRow[]): string {
    const picked = rows.filter((row) => row.picked && row.source !== null);
    if (picked.length === 0) return "No database is picked";
    const overwritten = picked.filter((row) => row.outcome === "overwrite");
    const renamed = picked.filter((row) => row.outcome !== "overwrite" && row.target !== row.source);
    const fresh = picked.filter((row) => row.outcome !== "overwrite" && row.target === row.source);
    const parts: string[] = [];
    if (overwritten.length > 0) {
        const who = listed(overwritten, (row) => row.target);
        parts.push(who ? `${who} ${overwritten.length === 1 ? "is" : "are"} overwritten` : `${overwritten.length} databases are overwritten`);
    }
    if (renamed.length > 0) {
        parts.push(listed(renamed, (row) => `${row.source} comes back as ${row.target}`) ?? `${renamed.length} come back under new names`);
    }
    if (fresh.length > 0) {
        const who = listed(fresh, (row) => row.target);
        parts.push(who ? `${who} ${fresh.length === 1 ? "is" : "are"} new there` : `${fresh.length} are new there`);
    }
    return parts.join(", ");
}

export function pickedCount(rows: DbRow[]): number {
    return rows.filter((row) => row.picked && row.source !== null).length;
}

/** What the button says, like "Restore 2 databases, 1 folder". */
export function restoreLabel(databases: number, folders: number): string {
    const parts = [...(databases > 0 ? [plural(databases, "database")] : []), ...(folders > 0 ? [plural(folders, "folder")] : [])];
    return parts.length > 0 ? `Restore ${parts.join(", ")}` : "Restore";
}

export { plural };

/** A folder source of the backup and where it goes. */
export interface FolderChoice {
    entryId: string;
    label: string;
    targetConfigId: string;
    targetPath: string;
    selected: boolean;
    /** null for everything in the source, a list for only these paths. */
    selection: ArchiveTreeSelection;
    showTree?: boolean;
    checkStatus?: "checking" | "empty" | "occupied" | "unverified";
}

/**
 * What a restore does to the path of a folder. `emptied` is a volume that exists and is emptied
 * before the backup goes in, which is a very different promise from replacing files of the same name.
 */
export type FolderOutcome = "replaces" | "emptied" | "empty" | "checking" | "unverified" | "incomplete" | "out";

export function folderOutcome(folder: FolderChoice, flat: boolean): FolderOutcome {
    if (!folder.selected) return "out";
    if (!folder.targetConfigId || !folder.targetPath.trim()) return "incomplete";
    if (folder.checkStatus === "occupied") return flat ? "emptied" : "replaces";
    if (folder.checkStatus === "empty") return "empty";
    if (folder.checkStatus === "unverified") return "unverified";
    return "checking";
}

/** Why the Restore button waits, or null when it can go. */
export function restoreBlocker(input: {
    needsServer: boolean;
    server: string;
    blockedBy: string | null;
    anything: boolean;
    folders: FolderChoice[];
    planError: string | null;
}): string | null {
    if (input.blockedBy) return input.blockedBy;
    if (!input.anything) return "Pick a database or a folder to restore";
    if (input.needsServer && !input.server) return "Pick the server the databases go to";
    const folder = input.folders.find((entry) => entry.selected && (!entry.targetConfigId || !entry.targetPath.trim()));
    if (folder) return `${folder.label} needs a directory source and a path`;
    const empty = input.folders.find((entry) => entry.selected && entry.selection !== null && entry.selection.length === 0);
    if (empty) return `No file of ${empty.label} is picked, leave the folder out instead`;
    return input.planError;
}
