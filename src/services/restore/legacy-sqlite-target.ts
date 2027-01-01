// LEGACY-FORMAT(read): Only the restore of a SQLite backup written before the seekable archive.
import { ValidationError } from "@/lib/logging/errors";
import { sqliteDatabases, sqliteTargetPath } from "@/lib/adapters/database/sqlite/databases";
import { assertTargetsConfirmed, restoredNames } from "./customer-databases";
import type { RestoreInput } from "./types";

/**
 * The file an older SQLite backup is restored into. Such a backup holds one database, which goes
 * into the one the request picks or names, else into the one the metadata of the backup lists.
 * Without any name it goes into the only file of the connection, and a connection with several asks
 * for one. The name it ends up with is checked against the databases customers hold, like a seekable
 * archive does right before it writes.
 */
export async function legacySqliteTarget(input: RestoreInput, config: Record<string, unknown>): Promise<string> {
    const databases = sqliteDatabases(config);
    const mapping = Array.isArray(input.databaseMapping) ? input.databaseMapping.filter((entry) => entry.selected) : [];
    let names = mapping.map((entry) => entry.targetName || entry.originalName);
    if (names.length === 0 && input.targetDatabaseName) names = [input.targetDatabaseName];
    if (names.length === 0) names = await restoredNames(input) ?? [];
    if (names.length === 0 && databases.length === 1) names = [databases[0].name];
    if (names.length !== 1) {
        throw new ValidationError(
            "This backup holds one SQLite database, so the restore needs the one database of the connection it goes into.",
            { field: "targetDatabaseName" }
        );
    }
    const target = sqliteTargetPath(config, names[0], mapping[0]?.originalName);
    await assertTargetsConfirmed(input, names);
    return target;
}
