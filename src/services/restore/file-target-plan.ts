/**
 * The targets of one restore into SQLite or Firebird, over the rules of `file-targets.ts`: checked
 * before the run starts, so a refusal answers the request, and again right before each database is
 * written.
 */

import { registry } from "@/lib/core/registry";
import type { DatabaseAdapter } from "@/lib/core/interfaces";
import { resolveAdapterConfig } from "@/lib/adapters/config-resolver";
import { sqliteFileName } from "@/lib/adapters/database/sqlite/databases";
import { isFileEngine } from "@/lib/core/restore-target-path";
import { createHost, resolveTransport, type ExecutionHost } from "@/lib/transport";
import { PermissionError, ValidationError } from "@/lib/logging/errors";
import prisma from "@/lib/prisma";
import { assertTargetsConfirmed, backupDatabaseNames } from "./customer-databases";
import type { DatabaseMappingEntry } from "./database-mapping";
import {
    assertDistinctTargets, assertFileConfirmed, fileSourceRow, makeRoom, mayPickAnyPath, resolveFileTarget, shownTarget,
    type FileSource, type FileTarget, type FileTargetRequest,
} from "./file-targets";
import type { RestoreCaller } from "./restore-targets";
import type { RestoreInput } from "./types";

export const NO_RESTORE_TARGET = "Restores into this connection are switched off. Switch on Restore target in its settings first.";

/** A host that connects only once something asks for it, and one connection for all of it. */
export function lazyHost(source: FileSource): { host: () => ExecutionHost; used: () => boolean; dispose: () => Promise<void> } {
    let host: ExecutionHost | null = null;
    return {
        host: () => (host ??= createHost(resolveTransport(registry.get(source.engine) as DatabaseAdapter, source.config))),
        used: () => host !== null,
        dispose: async () => {
            await host?.dispose().catch(() => {});
        },
    };
}

/**
 * Refuses a restore into a connection whose settings say it is no restore target. The restore page
 * leaves it out of its list, and the API has to keep to the same switch.
 */
export async function assertIsRestoreTarget(input: Pick<RestoreInput, "targetSourceId" | "scope" | "shared">): Promise<void> {
    if (input.shared || input.scope === "files" || !input.targetSourceId) return;
    const row = await prisma.adapterConfig.findUnique({ where: { id: input.targetSourceId }, select: { metadata: true } });
    let excluded = false;
    try {
        excluded = (JSON.parse(row?.metadata ?? "{}") as { isRestoreExcluded?: unknown } | null)?.isRestoreExcluded === true;
    } catch {
        // Metadata that cannot be read does not close the connection, like on the restore page.
    }
    if (excluded) throw new ValidationError(NO_RESTORE_TARGET, { field: "targetSourceId" });
}

/** What the request says about each database it restores, null when the backup does not list them. */
async function requestsOf(input: RestoreInput): Promise<FileTargetRequest[] | null> {
    const mapping = Array.isArray(input.databaseMapping) ? input.databaseMapping : [];
    if (mapping.length > 0) {
        return mapping.filter((entry) => entry.selected).map((entry) => ({
            originalName: entry.originalName,
            ...(entry.targetPath !== undefined ? { path: entry.targetPath } : { name: entry.targetName }),
        }));
    }
    const names = await backupDatabaseNames(input);
    if (!names) return null;
    const single = names.length === 1 ? input.targetDatabaseName || undefined : undefined;
    return names.map((name) => ({ originalName: name, name: single ?? name }));
}

/** The plan of a restore into files, by the database in the backup. */
export type FileTargetPlan = ReadonlyMap<string, FileTarget>;

/**
 * Checks where every database of a restore goes before anything starts. Null for an engine whose
 * databases are no files, for a customer's restore, and for a backup that does not list its
 * databases, whose targets are checked right before they are written.
 *
 * @throws PermissionError for a target that takes a right the caller lacks, ValidationError for a path
 *   nobody may write, two databases in one file, or a file whose overwrite is not confirmed.
 */
export async function planFileTargets(input: RestoreInput): Promise<FileTargetPlan | null> {
    const mapping = Array.isArray(input.databaseMapping) ? input.databaseMapping : [];
    const named = mapping.some((entry) => entry.targetPath !== undefined) || input.addToConnection === true;
    if (input.shared || input.scope === "files" || !input.targetSourceId) return null;
    const found = await fileSourceRow(input.targetSourceId);
    if (!found) {
        if (named) throw new ValidationError("targetPath and addToConnection are only for SQLite and Firebird, whose databases are files. Use targetName instead.", { field: "databaseMapping" });
        return null;
    }
    const requests = await requestsOf(input);
    const source: FileSource = {
        id: found.row.id, tenantId: found.row.tenantId, engine: found.engine,
        config: await resolveAdapterConfig(found.row) as Record<string, unknown>,
    };
    if (input.addToConnection && !mayPickAnyPath(input.caller, source)) {
        throw new PermissionError("sources:write", { message: "Adding a file to the connection needs the right to change the connection." });
    }
    // Databases nobody can name yet: only the one name the request gives is checked here, the rest
    // right before each is written.
    const checked = requests ?? (input.targetDatabaseName ? [{ originalName: "", name: input.targetDatabaseName }] : []);
    const connection = lazyHost(source);
    const targets: FileTarget[] = [];
    try {
        for (const request of checked) targets.push(await resolveFileTarget(source, request, input.caller, connection.host));
    } finally {
        await connection.dispose();
    }
    assertDistinctTargets(targets);
    for (const target of targets) assertFileConfirmed(target, input.overwriteUnsavedFiles);
    return requests && new Map(targets.map((target) => [target.originalName, target]));
}

/** The mapping with the target of each database as the plan found it, the way the run and its log name it. */
export function mappingOfPlan(mapping: DatabaseMappingEntry[], plan: FileTargetPlan): DatabaseMappingEntry[] {
    return mapping.map(({ targetPath: _path, ...entry }) => {
        const target = entry.selected ? plan.get(entry.originalName) : undefined;
        return target ? { ...entry, targetName: shownTarget(target) } : entry;
    });
}

/** A file a restore is about to write, checked and made ready. */
export interface ReadyFile {
    target: FileTarget;
    /** The config and the name the adapter writes that file with. */
    config: Record<string, unknown>;
    targetName: string;
    /** Takes back a file and folders the restore created, when it fails. Runs on a host without the signal of the run. */
    undo: ((host: ExecutionHost) => Promise<void>) | null;
}

/**
 * The check right before a database is written, with the links and files as they are now. The
 * target has to be the one the plan named, and a file that was new must still be missing.
 *
 * @throws ValidationError or PermissionError when it is not, so nothing is written.
 */
export async function readyFileTarget(
    input: RestoreInput,
    row: { id: string; tenantId: string; adapterId: string },
    config: Record<string, unknown>,
    database: { originalName: string; targetName: string },
    host: ExecutionHost
): Promise<ReadyFile | null> {
    if (input.shared || !isFileEngine(row.adapterId)) return null;
    const source: FileSource = { id: row.id, tenantId: row.tenantId, engine: row.adapterId, config };
    const caller: RestoreCaller | undefined = input.caller;
    const planned = input.fileTargets?.get(database.originalName);
    const request: FileTargetRequest = !planned
        ? { originalName: database.originalName, name: database.targetName }
        : { originalName: database.originalName, ...(planned.database !== null ? { name: planned.database } : { path: planned.path }) };
    const target = await resolveFileTarget(source, request, caller, () => host);
    if (!planned) {
        assertFileConfirmed(target, input.overwriteUnsavedFiles);
    } else if (target.database !== planned.database || target.path !== planned.path || (planned.state === "new" && target.state !== "new")) {
        throw new ValidationError(`What lies at ${planned.path} changed since the restore started, so nothing was written there.`);
    }
    await assertTargetsConfirmed(input, [shownTarget(target)]);

    const undo = await makeRoom(source, target, caller, host);
    if (target.database !== null) return { target, config, targetName: target.database, undo };
    // A file of no saved database: the adapter reads a config that names that file alone.
    return row.adapterId === "sqlite"
        ? { target, config: { ...config, databases: undefined, path: target.path }, targetName: sqliteFileName(target.path), undo }
        : { target, config, targetName: target.path, undo };
}
