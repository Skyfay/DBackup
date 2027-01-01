/**
 * What the restore page shows before a restore into SQLite or Firebird: what the caller may do with
 * the connection, and for each target what lies there. It answers by the same rules as the restore
 * itself (`file-targets.ts`), so a path the caller may not write says only that, and nobody searches
 * a server for files with it.
 */

import prisma from "@/lib/prisma";
import { resolveAdapterConfig } from "@/lib/adapters/config-resolver";
import { plainPath, sqliteDatabases } from "@/lib/adapters/database/sqlite/databases";
import { hostLocalReason } from "@/lib/adapters/host-local";
import { hasContainerMarker } from "@/lib/adapters/storage/docker/own-container";
import { NotFoundError, PermissionError, ValidationError } from "@/lib/logging/errors";
import { lazyHost } from "./file-target-plan";
import { assertDistinctTargets, fileSourceRow, isTakenRefusal, mayPickAnyPath, resolveFileTarget, type FileSource, type FileTarget, type FileTargetRequest, type FileTargetState } from "./file-targets";
import type { RestoreCaller } from "./restore-targets";

/** What the caller may do with the files of a connection. */
export interface FileTargetRights {
    /** Any path, also a new folder, rather than the saved databases and a new name beside them. */
    anyPath: boolean;
    /** The files are on the server DBackup runs on, where only a platform admin picks a path. */
    onThisServer: boolean;
    /** DBackup runs in a container, so a path on this server is one inside it. */
    inContainer: boolean;
    /** The SSH login new files belong to, null on this server and for Firebird. */
    login: string | null;
}

export type CheckedFileTarget =
    | {
        originalName: string; state: FileTargetState; path: string; database: string | null; newFolders: string[];
        /** Bytes of a file there now that the connection does not save, null for every other target. */
        size: number | null;
        /** Other connections of the tenant that back up this file. */
        usedBy: string[];
    }
    | {
        originalName: string;
        /** Why the restore would refuse it. */
        problem: string;
        /** A file the connection does not save has that name already. */
        taken: boolean;
    };

export interface FileTargetCheck {
    rights: FileTargetRights;
    targets: CheckedFileTarget[];
    /** Whether it asked the machine with the files, rather than only the connection. */
    looked: boolean;
}

/** The machine a SQLite connection reads its files on, to tell whether two connections mean one file. */
const machineOf = (config: Record<string, unknown>) => (config.mode === "ssh" ? `${String(config.host).toLowerCase()}:${Number(config.port) || 22}` : "here");

/** The other SQLite connections of the same tenant that save a file, by name. */
async function otherConnectionsWith(source: FileSource, path: string): Promise<string[]> {
    const rows = await prisma.adapterConfig.findMany({
        where: { type: "database", adapterId: "sqlite", tenantId: source.tenantId, id: { not: source.id } },
        select: { name: true, config: true },
    });
    return rows.filter((row) => {
        try {
            // The machine and the files of a config are no secret, so it is read as it is stored.
            const config = JSON.parse(row.config) as Record<string, unknown>;
            return machineOf(config) === machineOf(source.config) && sqliteDatabases(config).some((entry) => plainPath(entry.path) === path);
        } catch {
            return false;
        }
    }).map((row) => row.name).sort((a, b) => a.localeCompare(b));
}

/**
 * Checks the targets a person typed, each on its own, so one bad path leaves the others readable.
 *
 * @throws NotFoundError for a connection that does not exist here, ValidationError for one whose
 *   databases are no files.
 */
export async function checkFileTargets(sourceId: string, requests: FileTargetRequest[], caller: RestoreCaller): Promise<FileTargetCheck> {
    const exists = await prisma.adapterConfig.findFirst({ where: { id: sourceId, type: "database" }, select: { id: true } });
    if (!exists) throw new NotFoundError("Database source", sourceId);
    const found = await fileSourceRow(sourceId);
    if (!found) throw new ValidationError("Only the databases of SQLite and Firebird are files.");
    const source: FileSource = {
        id: found.row.id, tenantId: found.row.tenantId, engine: found.engine,
        config: await resolveAdapterConfig(found.row) as Record<string, unknown>,
    };
    const onThisServer = source.engine === "sqlite" && hostLocalReason(source.engine, source.config) !== null && source.config.mode !== "ssh";
    const login = source.engine === "sqlite" && source.config.mode === "ssh" && typeof source.config.username === "string" ? source.config.username : null;
    const rights: FileTargetRights = {
        anyPath: mayPickAnyPath(caller, source), onThisServer, login,
        inContainer: onThisServer && (await hasContainerMarker()),
    };

    const connection = lazyHost(source);
    const targets: CheckedFileTarget[] = [];
    const resolved: FileTarget[] = [];
    try {
        for (const request of requests) {
            try {
                const target = await resolveFileTarget(source, request, caller, connection.host);
                assertDistinctTargets([...resolved, target]);
                resolved.push(target);
                targets.push({
                    ...target,
                    size: target.state === "unsaved" ? (await connection.host().stat(target.path))?.size ?? null : null,
                    usedBy: source.engine === "sqlite" && target.database === null ? await otherConnectionsWith(source, target.path) : [],
                });
            } catch (error: unknown) {
                if (!(error instanceof PermissionError) && !(error instanceof ValidationError)) throw error;
                targets.push({ originalName: request.originalName, problem: error.message, taken: isTakenRefusal(error.message) });
            }
        }
    } finally {
        await connection.dispose();
    }
    return { rights, targets, looked: connection.used() };
}
