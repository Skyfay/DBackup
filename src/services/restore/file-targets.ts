/**
 * Where a restore into SQLite or Firebird writes, whose databases are files. A request names a
 * database the connection saves, a file name beside one (SQLite), or a whole path. This module says
 * which file that really is and whether the caller may write it:
 *
 * - Whoever may restore overwrites the databases the connection saves, and adds a SQLite file under
 *   a new name in a folder of one of them.
 * - Any other path, and a file that is there and that the connection does not save, takes the right
 *   to change the connection, see `mayPickAnyPath`, since such a person could save that path in the
 *   connection first. An existing file also needs `overwriteUnsavedFiles`.
 * - Nobody writes into the folders of DBackup itself.
 *
 * `RestoreService` asks before it starts a run, and the restore asks again right before it writes
 * each database, since a link or a file may change meanwhile. A customer's restore of a shared
 * database names no target and never comes here.
 */

import prisma from "@/lib/prisma";
import type { ExecutionHost } from "@/lib/transport";
import { aliasesOfTarget } from "@/lib/adapters/database/firebird/connection";
import { folderOf, plainPath, sqliteDatabases, type SqliteDatabase } from "@/lib/adapters/database/sqlite/databases";
import { createTargetFile, inspectTargetFile } from "@/lib/adapters/database/sqlite/target-file";
import { hostLocalReason } from "@/lib/adapters/host-local";
import { OWN_DATA_REFUSED, ownDataRefusal } from "@/lib/adapters/own-data";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { isFileEngine, looksLikePath, SQLITE_SIDE_FILE, targetPathProblem, type FileEngine } from "@/lib/core/restore-target-path";
import { PermissionError, ValidationError } from "@/lib/logging/errors";
import { callerReachesHost, type RestoreCaller } from "./restore-targets";

/** The connection a restore writes into, its config resolved with its logins. */
export interface FileSource {
    id: string;
    tenantId: string;
    engine: FileEngine;
    config: Record<string, unknown>;
}

/** What a request says about the target of one database: a name, or a whole path. */
export interface FileTargetRequest {
    /** The database in the backup. */
    originalName: string;
    name?: string;
    path?: string;
}

/**
 * What a target is: a database the connection saves, a file that is not there yet, a file that is
 * there and that the connection does not save, or a Firebird path, which DBackup cannot look at.
 */
export type FileTargetState = "saved" | "new" | "unsaved" | "unchecked";

export interface FileTarget {
    originalName: string;
    state: FileTargetState;
    /** The database of the connection it is, null for any other file. */
    database: string | null;
    /** The file, with every link resolved unless it is a saved one. */
    path: string;
    /** The folders the restore creates for it. */
    newFolders: string[];
}

export const OTHER_FOLDER_REFUSED = "Only the file name can change here. Another folder needs the right Change databases.";
export const OTHER_FOLDER_LOCAL_REFUSED = "These files are on the DBackup server. Only a platform admin can pick another folder there.";
export const FIREBIRD_PATH_REFUSED = "You can restore into the databases saved in this connection. A new database or another path needs the right Change databases.";
export const OWN_FOLDER_REFUSED = "This folder holds the database of DBackup itself. Pick another folder.";
const TAKEN = " is already there and ";
const OWN_FILES_REFUSED = "This folder holds files of DBackup itself. Pick another folder.";

/**
 * Whether the caller may restore into any path of the connection, which is who may change the
 * connection: `sources:write` in its tenant, and for one that reaches the server DBackup runs on a
 * platform admin with a session in the home tenant, see `callerReachesHost`.
 */
export function mayPickAnyPath(caller: RestoreCaller | undefined, source: FileSource): boolean {
    if (!caller || caller.allTenants) return false;
    if (hostLocalReason(source.engine, source.config)) return callerReachesHost(caller);
    if (caller.isPlatformAdmin) return true;
    return caller.tenantId === source.tenantId && !!caller.permissions?.includes(PERMISSIONS.SOURCES.WRITE);
}

const denied = (message: string) => new PermissionError(PERMISSIONS.SOURCES.WRITE, { message });
const invalid = (message: string) => new ValidationError(message, { field: "databaseMapping" });
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
/** Whether a refusal means that another file has the name already, so a copy takes the next one. */
export const isTakenRefusal = (message: string) => message.includes(TAKEN);
/** The real folder of a resolved path, without the last separator. */
const realFolder = (path: string) => folderOf(path).replace(/(.)\/$/, "$1");

function savedTarget(originalName: string, entry: SqliteDatabase): FileTarget {
    return { originalName, state: "saved", database: entry.name, path: entry.path, newFolders: [] };
}

/** The saved databases of a Firebird connection. */
function firebirdDatabases(config: Record<string, unknown>): SqliteDatabase[] {
    const listed = Array.isArray(config.databases) ? config.databases as Partial<SqliteDatabase>[] : [];
    return listed.filter((entry): entry is SqliteDatabase => typeof entry?.name === "string" && typeof entry.path === "string");
}

/**
 * The target of a Firebird database. The server alone sees its files, so a path is never looked at:
 * it is the file of a saved database, or one nobody checked.
 */
function firebirdTarget(source: FileSource, request: FileTargetRequest, anyPath: boolean): FileTarget {
    const databases = firebirdDatabases(source.config);
    const { originalName, name } = request;
    const alias = name === undefined ? undefined : databases.find((entry) => entry.name === name);
    if (alias) return savedTarget(originalName, alias);
    // The name the backup gives its database picks no file, whoever wrote the backup chose it.
    if (name !== undefined && (name === originalName || !looksLikePath(name))) {
        throw invalid(`${name} is no database saved in this connection. Pick a saved one${anyPath ? " or enter the whole path of a file" : ""}.`);
    }
    const path = request.path ?? name ?? "";
    const reached = aliasesOfTarget(databases, path)[0];
    const saved = databases.find((entry) => entry.name === reached);
    if (saved) return savedTarget(originalName, saved);
    if (!anyPath) throw denied(FIREBIRD_PATH_REFUSED);
    const problem = targetPathProblem("firebird", path);
    if (problem) throw invalid(problem);
    return { originalName, state: "unchecked", database: null, path, newFolders: [] };
}

/** The path a SQLite request names, or the saved database it means by name. */
function sqlitePathOfRequest(databases: SqliteDatabase[], request: FileTargetRequest): string | SqliteDatabase {
    if (request.path !== undefined) {
        const problem = targetPathProblem("sqlite", request.path);
        if (problem) throw invalid(problem);
        return request.path;
    }
    const name = request.name ?? request.originalName;
    const known = databases.find((entry) => entry.name === name);
    if (known) return known;
    if (/[/\\]/.test(name) || ["", ".", ".."].includes(name)) throw invalid(`${name || "An empty name"} is no file name. Name a file without a folder, or send its whole path as targetPath.`);
    if (SQLITE_SIDE_FILE.test(name)) throw invalid("SQLite keeps files of its own under names that end in -wal, -shm or -journal. Pick another name.");
    // Beside the database the backup came from, else beside the first one.
    const beside = databases.find((entry) => entry.name === request.originalName) ?? databases[0];
    return `${folderOf(beside.path)}${name}`;
}

/** The target of a SQLite database, looked at on the machine that writes it. */
async function sqliteTarget(source: FileSource, request: FileTargetRequest, anyPath: boolean, host: () => ExecutionHost): Promise<FileTarget> {
    const databases = sqliteDatabases(source.config);
    if (databases.length === 0) throw invalid("This SQLite connection names no database file.");
    const { originalName } = request;
    const wanted = sqlitePathOfRequest(databases, request);
    if (typeof wanted !== "string") return savedTarget(originalName, wanted);
    const written = databases.find((entry) => plainPath(entry.path) === plainPath(wanted));
    if (written) return savedTarget(originalName, written);

    const otherFolder = hostLocalReason(source.engine, source.config) ? OTHER_FOLDER_LOCAL_REFUSED : OTHER_FOLDER_REFUSED;
    // Before anything is looked at, so nobody searches the server for files with it.
    const folder = plainPath(folderOf(wanted));
    if (!anyPath && !databases.some((entry) => plainPath(folderOf(entry.path)) === folder)) throw denied(otherFolder);

    const found = await inspectTargetFile(host(), wanted, databases.map((entry) => entry.path));
    if (!found) throw invalid(`${wanted} leads through a link or a file that goes nowhere. Pick another path.`);
    const same = databases.find((_, index) => found.saved[index].same);
    if (same) return savedTarget(originalName, same);
    if (!anyPath && !found.saved.some((entry) => entry.folder !== "" && entry.folder === realFolder(found.path))) throw denied(otherFolder);

    const own = await ownDataRefusal("sqlite", { mode: source.config.mode, path: found.path });
    if (own) throw invalid(own === OWN_DATA_REFUSED ? OWN_FOLDER_REFUSED : OWN_FILES_REFUSED);

    const name = fileName(found.path);
    if (found.kind === "missing") {
        if (!found.writable) throw invalid(`DBackup has no permission to write to ${found.folder}.`);
        return { originalName, state: "new", database: null, path: found.path, newFolders: found.newFolders };
    }
    if (!anyPath) throw denied(`${name}${TAKEN}not part of this connection. Pick another name, or ask an admin of your team.`);
    if (found.kind === "directory") throw invalid(`${found.path} is a folder. Add the name of the file.`);
    if (found.kind === "other") throw invalid(`${name}${TAKEN}is no SQLite database. Pick another name.`);
    if (!found.writable) throw invalid(`DBackup has no permission to write to ${found.path}.`);
    return { originalName, state: "unsaved", database: null, path: found.path, newFolders: [] };
}

/**
 * The file a request for one database means, refused when the caller may not write it.
 *
 * @param host The machine that writes, only asked for a SQLite file the connection does not save.
 * @throws PermissionError when the target takes the right to change the connection, ValidationError
 *   for a path nobody may write.
 */
export async function resolveFileTarget(source: FileSource, request: FileTargetRequest, caller: RestoreCaller | undefined, host: () => ExecutionHost): Promise<FileTarget> {
    const anyPath = mayPickAnyPath(caller, source);
    return source.engine === "firebird" ? firebirdTarget(source, request, anyPath) : sqliteTarget(source, request, anyPath, host);
}

/** Refuses a target that may replace a file DBackup does not know, unless the request confirms it. */
export function assertFileConfirmed(target: FileTarget, confirmed: boolean | undefined): void {
    if (confirmed === true || target.state === "saved" || target.state === "new") return;
    throw new ValidationError(
        target.state === "unsaved"
            ? `${target.path} is already there and not part of this connection, so the restore would replace it. Confirm it with overwriteUnsavedFiles.`
            : `DBackup cannot check whether there is already a database at ${target.path}, and a restore replaces it. Confirm it with overwriteUnsavedFiles.`,
        { field: "overwriteUnsavedFiles" }
    );
}

/** How a target is named in the log, in History and for the databases customers hold: its name when saved, else its path. */
export function shownTarget(target: Pick<FileTarget, "database" | "path">): string {
    return target.database ?? target.path;
}

/** Refuses two databases of one backup that go into the same file. */
export function assertDistinctTargets(targets: readonly FileTarget[]): void {
    const seen = new Map<string, string>();
    for (const target of targets) {
        const key = target.database === null ? `path:${target.path}` : `name:${target.database}`;
        const other = seen.get(key);
        if (other !== undefined) throw invalid(`${other} and ${target.originalName} would go into the same file, ${target.path}. Give one of them another path.`);
        seen.set(key, target.originalName);
    }
}

/** The row of a connection as a file target needs it, null for an engine whose databases are no files. */
export async function fileSourceRow(sourceId: string) {
    const row = await prisma.adapterConfig.findUnique({ where: { id: sourceId } });
    return row && row.type === "database" && isFileEngine(row.adapterId) ? { row, engine: row.adapterId } : null;
}

/**
 * Creates the file of a new SQLite target right before the restore writes it, with the folders it
 * needs. A saved file whose folder is gone gets its folder back for whoever may pick any path.
 *
 * @returns Takes back what it created, for a restore that fails or is cancelled. Null when it
 *   created nothing.
 */
export async function makeRoom(source: FileSource, target: FileTarget, caller: RestoreCaller | undefined, host: ExecutionHost): Promise<((host: ExecutionHost) => Promise<void>) | null> {
    if (source.engine !== "sqlite") return null;
    if (target.state === "new") return createTargetFile(host, target);
    if (target.state !== "saved" || !mayPickAnyPath(caller, source)) return null;
    if (!target.path.startsWith("/") || (await host.stat(target.path))) return null;
    const found = await inspectTargetFile(host, target.path, []);
    return found?.kind === "missing" && found.newFolders.length > 0 ? createTargetFile(host, found) : null;
}
