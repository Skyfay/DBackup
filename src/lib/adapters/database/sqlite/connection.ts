import { transportSuffix, type ExecutionHost } from "@/lib/transport";
import type { DatabaseAdapter, DatabaseInfo } from "@/lib/core/interfaces";
import { sqliteDatabases, type SqliteDatabase } from "./databases";

const NO_HOST_MESSAGE = "SQLite adapter requires an execution host. Call it through withHost().";

/** The sqlite3 binary, honouring an explicitly configured path. */
export function binaryOf(config: Record<string, unknown>): string {
    return (config.sqliteBinaryPath as string) || "sqlite3";
}

const TABLE_COUNT_QUERY =
    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';";

export const test: NonNullable<DatabaseAdapter["test"]> = async (config, host) => {
    if (!host) {
        return { success: false, message: NO_HOST_MESSAGE };
    }

    const databases = sqliteDatabases(config);
    if (databases.length === 0) {
        return { success: false, message: "No database file configured." };
    }
    const via = transportSuffix(host);

    try {
        const binary = await host.which(binaryOf(config));

        const versionResult = await host.exec([binary, "--version"]);
        if (versionResult.code !== 0) {
            return { success: false, message: versionResult.stderr.trim() || "sqlite3 is not available" };
        }
        // "3.37.0 2021-11-27 ..." -> "3.37.0"
        const version = versionResult.stdout.split(" ")[0].trim();

        // The transport reports file metadata the same way on both sides, so
        // this replaces the fs.access / `test -f` pair.
        const missing: string[] = [];
        for (const database of databases) {
            if (!(await host.stat(database.path))) missing.push(`'${database.path}'`);
        }
        if (missing.length > 0) {
            return { success: false, message: `Database file${missing.length === 1 ? "" : "s"} at ${missing.join(", ")} not found.` };
        }

        const count = databases.length > 1 ? `, ${databases.length} files found` : "";
        return { success: true, message: `SQLite connection successful${via}${count}.`, version };
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, message: `Connection failed: ${message}` };
    }
};

export const getDatabases: NonNullable<DatabaseAdapter["getDatabases"]> = async (config) => {
    return sqliteDatabases(config).map((database) => database.name);
};

/** Size and table count of one file. Both are optional, the name and the path alone are still useful. */
async function statsOf(database: SqliteDatabase, binary: string | null, host: ExecutionHost): Promise<DatabaseInfo> {
    const info: DatabaseInfo = { name: database.name, path: database.path };
    try {
        const stats = await host.stat(database.path);
        // sqlite3 would create a file that is not there, so nothing queries one.
        if (!stats) return info;
        info.sizeInBytes = stats.size;
        if (!binary) return info;
        const result = await host.exec([binary, database.path, TABLE_COUNT_QUERY]);
        const count = result.code === 0 ? parseInt(result.stdout.trim(), 10) : NaN;
        if (!Number.isNaN(count)) info.tableCount = count;
    } catch {
        // What was read so far stays.
    }
    return info;
}

export const getDatabasesWithStats: NonNullable<DatabaseAdapter["getDatabasesWithStats"]> = async (config, host) => {
    const databases = sqliteDatabases(config);
    if (!host) return databases.map(({ name, path }) => ({ name, path }));

    const binary = await host.which(binaryOf(config)).catch(() => null);
    const result: DatabaseInfo[] = [];
    for (const database of databases) result.push(await statsOf(database, binary, host));
    return result;
};
