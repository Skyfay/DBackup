import { AdapterError } from "@/lib/logging/errors";
import { DatabaseAdapter } from "@/lib/core/interfaces";
import { LogLevel, LogType } from "@/lib/core/logs";
import fs from "fs/promises";
import { ownDataRefusal } from "@/lib/adapters/own-data";
import { binaryOf, getDatabases } from "./connection";
import { dotArgument, sqliteDatabases, sqlitePathOf } from "./databases";

/**
 * SQLite backup via the sqlite3 `.backup` dot command, which takes a consistent
 * online snapshot rather than dumping SQL text.
 *
 * `.backup` writes to a path, so the destination is requested from the
 * transport: on a direct host that is the final file, over SSH it is a remote
 * temp file whose bytes are fetched and cleaned up afterwards. The SSH path used
 * to do that by hand and then stream the file back with `cat`.
 */
// LEGACY-FORMAT(write): Part of DatabaseAdapter.dump, which no job calls anymore. dumpOne()
// wraps it, so move the body into dumpOne() when dump() leaves the interface.
export const dump: DatabaseAdapter["dump"] = async (config, destinationPath, host, onLog, onProgress) => {
    const startedAt = new Date();
    const logs: string[] = [];

    const log = (msg: string, level: LogLevel = "info", type: LogType = "general", details?: string) => {
        logs.push(msg);
        if (onLog) onLog(msg, level, type, details);
    };

    try {
        if (!host) {
            throw new Error("SQLite adapter requires an execution host. Call it through withHost().");
        }

        // No run reads the own database of DBackup, also through a link that points there by now.
        const ownData = await ownDataRefusal("sqlite", config as Record<string, unknown>);
        if (ownData) throw new Error(ownData);

        const databases = sqliteDatabases(config);
        if (databases.length !== 1) throw new Error("A SQLite dump holds one database file, name the one to back up.");
        const dbPath = databases[0].path;
        const binary = await host.which(binaryOf(config));

        // sqlite3 creates a file that is not there, and the backup would be an empty database.
        if (!(await host.stat(dbPath))) throw new Error(`Database file at '${dbPath}' not found.`);

        log(`Starting SQLite dump of ${dbPath}...`);

        await host.captureOutput(destinationPath, {}, async (hostPath) => {
            const argv = [binary, dbPath, `.backup ${dotArgument(hostPath)}`];
            log(`Dumping database: ${dbPath}`, "info", "command", argv.join(" "));

            const result = await host.exec(argv);
            if (result.code !== 0) {
                throw new Error(
                    `sqlite3 exited with code ${result.code}: ${result.stderr.trim() || result.stdout.trim()}`,
                );
            }
            if (result.stderr.trim()) {
                log(`[SQLite Stderr]: ${result.stderr.trim()}`);
            }
        });

        const stats = await fs.stat(destinationPath);
        onProgress?.(100);
        log(`Dump completed successfully (${stats.size} bytes).`);

        return {
            success: true,
            path: destinationPath,
            size: stats.size,
            logs,
            startedAt,
            completedAt: new Date(),
        };
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        log(`Error during dump: ${message}`);
        return {
            success: false,
            error: message,
            logs,
            startedAt,
            completedAt: new Date(),
        };
    }
};

/**
 * The files a job backs up: the ones it picked, or every file of the connection when it picked
 * none. A connection with a single path has one database, so the selection says nothing there. A
 * picked database the connection no longer has fails the run, rather than leaving it out unnoticed.
 */
export const listDumpEntries: NonNullable<DatabaseAdapter["listDumpEntries"]> = async (config, selected, host) => {
    const names = await getDatabases(config, host);
    if (selected.length === 0 || !Array.isArray(config.databases)) return names;
    for (const name of selected) sqlitePathOf(config, name);
    return [...new Set(selected)];
};

/** Snapshot of one file of the connection, thrown on failure as the seekable archive writer expects. */
export const dumpOne: NonNullable<DatabaseAdapter["dumpOne"]> = async (config, dbName, destinationPath, host, onLog) => {
    const one = { ...config, path: sqlitePathOf(config, dbName), databases: undefined };
    const result = await dump(one, destinationPath, host, onLog);
    if (!result.success) {
        throw new AdapterError("sqlite", "dump", result.error ?? "SQLite dump failed");
    }
    return { size: result.size ?? 0 };
};
