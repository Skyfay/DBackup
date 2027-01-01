import prisma from "@/lib/prisma";
import { logger } from "@/lib/logging/logger";
import { NotFoundError, wrapError } from "@/lib/logging/errors";
import { normalizeDatabaseMapping } from "@/services/restore/database-mapping";
import type { FileTarget } from "@/services/restore/file-targets";
import { findDestination, type DestinationLookup } from "@/services/sharing/destination-access";
import type { FileRestoreTarget } from "@/services/restore/file-restore";
import type { RestoreScope } from "@/services/restore/types";

/**
 * What the audit log names of a backup and of what was done with it. Entries keep names, since an
 * id says nothing once the destination, the job or the connection is gone. Reads never throw, a
 * failed one leaves the entry shorter and the action it records goes on.
 */

const log = logger.child({ service: "BackupAudit" });

export interface BackupAuditDetails {
    /** The path of the backup at its destination. */
    file: string;
    destination?: string;
    /** The job whose folder the backup lies in, while a job of that name exists. */
    job?: string;
}

/** The folder of the job a backup lies in, as the runner writes it: `<job>/<file>` or `<job>/<chain>/<file>`. */
function jobFolderOf(file: string): string | null {
    // Some routes hand the path on from an unchecked body.
    if (typeof file !== "string") return null;
    const parts = file.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    // Older versions put every job folder under a shared `backups` folder.
    return parts[0] === "backups" && parts.length > 2 ? parts[1] : parts[0];
}

/** The names of connections by id, the ones that could not be read left out. */
async function connectionNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    try {
        const rows = await prisma.adapterConfig.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
        return new Map(rows.map((row) => [row.id, row.name]));
    } catch (error) {
        log.warn("Could not name connections for the audit log", { count: ids.length }, wrapError(error));
        return new Map();
    }
}

/**
 * The name of a destination as the tenant that runs now sees it, also one another tenant provides
 * to it, which the tenant filter keeps out of `connectionNames`. Null when it could not be read. A
 * directory source only when the lookup asks for one, like the target of a restore of files.
 */
export async function destinationAuditName(destinationId: string, lookup: DestinationLookup = {}): Promise<string | null> {
    try {
        return (await findDestination(destinationId, undefined, lookup)).row.name;
    } catch (error) {
        // A destination the tenant may not use reads like one that is gone, without a name.
        if (!(error instanceof NotFoundError)) log.warn("Could not name a destination for the audit log", { destinationId }, wrapError(error));
        return null;
    }
}

/** The job a backup belongs to, by the folder it lies in. Null when no job has that name any more. */
async function jobOfFolder(folder: string | null): Promise<string | null> {
    if (!folder) return null;
    try {
        const job = await prisma.job.findFirst({ where: { name: folder }, select: { name: true } });
        return job?.name ?? null;
    } catch (error) {
        log.warn("Could not name the job of a backup for the audit log", {}, wrapError(error));
        return null;
    }
}

/** A backup by its path, the name of its destination and the job it belongs to. */
export async function backupAuditDetails(destinationId: string, file: string): Promise<BackupAuditDetails> {
    const [destination, job] = await Promise.all([destinationAuditName(destinationId), jobOfFolder(jobFolderOf(file))]);
    return { file, ...(destination ? { destination } : {}), ...(job ? { job } : {}) };
}

/** A restore as the request asked for it. Everything past the backup comes unchecked from the body. */
export interface RestoreAuditInput {
    destinationId: string;
    file: string;
    executionId?: string;
    scope?: RestoreScope;
    targetSourceId?: unknown;
    targetDatabaseName?: unknown;
    /** An object of renames or a list of entries. */
    databaseMapping?: unknown;
    /** Entries with the connection each folder goes into. */
    directoryMapping?: unknown;
    /** SQLite and Firebird: the file of each database, as the restore checked it. */
    fileTargets?: readonly FileTarget[];
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/** The databases a restore picked, with the name each one got when it was renamed. None when it restores all of them. */
function restoredDatabases(mapping: unknown, targetDatabaseName: unknown): string[] {
    let entries: ReturnType<typeof normalizeDatabaseMapping>;
    try {
        entries = normalizeDatabaseMapping(mapping);
    } catch {
        entries = undefined;
    }
    if (entries) {
        return entries
            .filter((entry) => entry.selected)
            .map((entry) => (entry.targetName === entry.originalName ? entry.originalName : `${entry.originalName} as ${entry.targetName}`));
    }
    const single = text(targetDatabaseName);
    return single ? [single] : [];
}

/**
 * The databases of a restore into files, each with the file it goes into when the connection does
 * not save it, the folders the restore creates and the unknown files it replaces.
 */
function restoredFiles(targets: readonly FileTarget[]): { databases: string[]; newFolders?: string[]; replacedFiles?: string[] } {
    const shownTarget = (target: FileTarget) => target.database ?? target.path;
    const newFolders = targets.flatMap((target) => target.newFolders);
    const replaced = targets.filter((target) => target.state === "unsaved" || target.state === "unchecked").map((target) => target.path);
    return {
        databases: targets.map((target) => (shownTarget(target) === target.originalName ? target.originalName : `${target.originalName} as ${shownTarget(target)}`)),
        ...(newFolders.length > 0 ? { newFolders: [...new Set(newFolders)] } : {}),
        ...(replaced.length > 0 ? { replacedFiles: replaced } : {}),
    };
}

/** The connections the picked folders go into. */
function folderTargetsOf(mapping: unknown): string[] {
    if (!Array.isArray(mapping)) return [];
    return mapping.flatMap((entry: unknown) => {
        if (!entry || typeof entry !== "object") return [];
        const { selected, targetConfigId } = entry as Record<string, unknown>;
        const id = selected === true ? text(targetConfigId) : null;
        return id ? [id] : [];
    });
}

/** A restore of a backup: the backup, the connections it went into and the databases it picked. */
export async function restoreAuditDetails(input: RestoreAuditInput): Promise<Record<string, unknown>> {
    const withDatabases = input.scope !== "files";
    const withFolders = input.scope !== "databases";
    const source = withDatabases ? text(input.targetSourceId) : null;
    const targetIds = [...new Set([...(source ? [source] : []), ...(withFolders ? folderTargetsOf(input.directoryMapping) : [])])];

    const [backup, names] = await Promise.all([backupAuditDetails(input.destinationId, input.file), connectionNames(targetIds)]);
    const target = targetIds.flatMap((id) => names.get(id) ?? []).join(", ");
    const files = withDatabases && input.fileTargets ? restoredFiles(input.fileTargets) : null;
    const { databases, ...fileDetails } = files ?? { databases: withDatabases ? restoredDatabases(input.databaseMapping, input.targetDatabaseName) : [] };

    return {
        action: "restore",
        ...backup,
        ...(target ? { target } : {}),
        ...(databases.length > 0 ? { databases } : {}),
        ...fileDetails,
        ...(input.executionId ? { executionId: input.executionId } : {}),
    };
}

/** Where a restore of files wrote them: back where they came from, or a folder of a connection. */
export async function fileRestoreTarget(target: Exclude<FileRestoreTarget, { kind: "download" }>): Promise<{ target?: string; targetPath?: string }> {
    if (target.kind === "origin") return { target: "Original location" };
    const name = (await connectionNames([target.configId])).get(target.configId);
    return { ...(name ? { target: name } : {}), targetPath: target.basePath };
}
