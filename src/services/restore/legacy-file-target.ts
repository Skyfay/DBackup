// LEGACY-FORMAT(read): Only the restore of a SQLite or Firebird backup written before the seekable archive.
import { ValidationError } from "@/lib/logging/errors";
import type { BackupResult } from "@/lib/core/interfaces";
import type { ExecutionHost } from "@/lib/transport";
import { sqliteDatabases } from "@/lib/adapters/database/sqlite/databases";
import { isFileEngine } from "@/lib/core/restore-target-path";
import { addRestoredFile } from "./added-files";
import { assertTargetsConfirmed, restoredNames } from "./customer-databases";
import { readyFileTarget, type ReadyFile } from "./file-target-plan";
import type { RestoreInput } from "./types";

type Config = Record<string, unknown>;
type Wanted = { originalName: string; targetName: string };

/** The databases an older backup is restored into, by what the request names, else by what the service planned. */
function requested(input: RestoreInput): Wanted[] {
    const mapping = Array.isArray(input.databaseMapping) ? input.databaseMapping.filter((entry) => entry.selected) : [];
    if (mapping.length > 0) return mapping.map((entry) => ({ originalName: entry.originalName, targetName: entry.targetName || entry.originalName }));
    const planned = input.fileTargets?.size === 1 ? [...input.fileTargets.values()][0] : undefined;
    if (planned) return [{ originalName: planned.originalName, targetName: planned.database ?? planned.path }];
    return input.targetDatabaseName ? [{ originalName: "", targetName: input.targetDatabaseName }] : [];
}

/**
 * The one database an older SQLite backup goes into. Without any name of the request it goes into the
 * one the metadata of the backup lists, or into the only file of the connection, and a connection
 * with several asks for one.
 */
async function sqliteTarget(input: RestoreInput, config: Config): Promise<Wanted> {
    let wanted = requested(input);
    if (wanted.length === 0) wanted = (await restoredNames(input) ?? []).map((name) => ({ originalName: name, targetName: name }));
    const databases = sqliteDatabases(config);
    if (wanted.length === 0 && databases.length === 1) wanted = [{ originalName: databases[0].name, targetName: databases[0].name }];
    if (wanted.length !== 1) {
        throw new ValidationError(
            "This backup holds one SQLite database, so the restore needs the one database of the connection it goes into.",
            { field: "targetDatabaseName" }
        );
    }
    return wanted[0];
}

/** The config the adapter restores an older backup with, each target as the path of its file. */
function configFor(adapterId: string, config: Config, files: ReadyFile[]): Config {
    if (adapterId === "sqlite") return { ...config, databases: undefined, path: files[0].target.path };
    const databaseMapping = files.map(({ target }) => ({ originalName: target.originalName, targetName: target.path, selected: true }));
    return { ...config, databaseMapping, targetDatabaseName: undefined };
}

/**
 * Restores an older backup into the files of a SQLite or Firebird connection: each file is checked
 * like the one of a seekable archive right before the write, and a new one goes again when the
 * restore fails. Any other engine restores by name, unchanged.
 */
export async function legacyFileRestore(
    input: RestoreInput,
    row: { id: string; tenantId: string; adapterId: string },
    config: Config,
    host: ExecutionHost,
    log: (message: string, level?: "info" | "success" | "warning") => void,
    restore: (config: Config) => Promise<BackupResult>
): Promise<BackupResult> {
    if (!isFileEngine(row.adapterId)) return restore(config);
    const wanted = row.adapterId === "sqlite" ? [await sqliteTarget(input, config)] : requested(input);
    // A Firebird backup whose request names nothing goes back into the saved databases it came from.
    if (wanted.length === 0) return restore(config);

    const files: ReadyFile[] = [];
    const takeBack = async () => {
        for (const file of files) await file.undo?.(host).catch(() => {});
    };
    try {
        for (const entry of wanted) {
            const file = await readyFileTarget(input, row, config, entry, host);
            if (!file) {
                await assertTargetsConfirmed(input, [entry.targetName]);
                return await restore(config);
            }
            files.push(file);
            log(`Target file: ${file.target.path}`, "info");
        }
        const result = await restore(configFor(row.adapterId, config, files));
        if (!result.success) {
            await takeBack();
            return result;
        }
        for (const file of files) await addRestoredFile(input, file.target, log);
        return result;
    } catch (error: unknown) {
        await takeBack();
        throw error;
    }
}
