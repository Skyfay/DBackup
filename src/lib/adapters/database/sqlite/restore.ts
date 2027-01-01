import path from "path";
import { DatabaseAdapter } from "@/lib/core/interfaces";
import type { ExecResult, ExecutionHost } from "@/lib/transport";
import { AdapterError } from "@/lib/logging/errors";
import { ownDataRefusal } from "@/lib/adapters/own-data";

export const prepareRestore: NonNullable<DatabaseAdapter["prepareRestore"]> = async () => {
    // SQLite needs no preparation: the restore writes a single file.
};

/** How long sqlite3 waits for an app that holds a lock on the file. */
const LOCK_WAIT = ".timeout 15000";

const problemOf = (result: ExecResult) => result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;

/** sqlite3 does not read the file as a database, like one that is encrypted or something else entirely. */
const notADatabase = (result: ExecResult) => /not a database|file is encrypted/i.test(problemOf(result));

/** What sqlite3 says when the page size of the backup differs from that of a target in WAL mode. */
const readOnlyTarget = (result: ExecResult) => /readonly database/i.test(problemOf(result));

/** A path as the argument of a sqlite3 dot command, which splits its line at spaces and reads quotes. */
function dotArgument(filePath: string): string {
    if (/^[\w./:@%+,=-]+$/.test(filePath)) return filePath;
    return `"${filePath.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

interface Target {
    host: ExecutionHost;
    binary: string;
    dbPath: string;
    log: (msg: string) => void;
}

/** Runs one command on the host, thrown with its output when it fails. */
async function run(host: ExecutionHost, argv: string[], failure: string): Promise<void> {
    const result = await host.exec(argv);
    if (result.code !== 0) throw new Error(`${failure}: ${problemOf(result)}`);
}

/**
 * Keeps a copy of the current database beside it before a restore writes into it.
 *
 * `cp` creates the copy, so it gets the permissions of the database, and sqlite3 then writes the
 * state of the database into it. A copy of the file alone misses what an app in WAL mode wrote last,
 * which still lies in the `-wal` file. A file that is no database keeps the plain copy and is moved
 * out of the way, since sqlite3 cannot write into it either.
 */
async function keepExisting({ host, binary, dbPath, log }: Target): Promise<void> {
    if (!(await host.stat(dbPath))) {
        log("No existing database to back up.");
        return;
    }

    const writable = await host.exec(["test", "-w", dbPath]);
    if (writable.code !== 0) throw new Error(`DBackup has no permission to write to ${dbPath}`);

    const copyPath = `${dbPath}.bak-${Date.now()}`;
    log(`Backing up existing database to ${copyPath}`);
    await run(host, ["cp", dbPath, copyPath], "Could not back up the existing database");
    const copied = await host.exec([binary, "-cmd", LOCK_WAIT, dbPath, `.backup ${dotArgument(copyPath)}`]);
    if (copied.code === 0) return;
    if (!notADatabase(copied)) {
        await host.exec(["rm", "-f", copyPath]);
        throw new Error(`Could not back up the existing database: ${problemOf(copied)}`);
    }

    log("The existing file is no database sqlite3 can read, so it is replaced.");
    await run(host, ["rm", "-f", dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`], "Could not remove the existing file");
}

/**
 * Writes the backup into the database file through sqlite3, which takes the locks of the file. So
 * an app that has it open reads the restored data afterwards, and never goes on writing into a file
 * that was deleted under it. The file also keeps its owner and its permissions.
 */
async function writeInto({ host, binary, dbPath, log }: Target, stagedPath: string): Promise<void> {
    const argv = [binary, "-cmd", LOCK_WAIT, dbPath, `.restore ${dotArgument(stagedPath)}`];
    log(`Executing: ${argv.join(" ")}`);

    let result = await host.exec(argv);
    if (result.code !== 0 && readOnlyTarget(result)) {
        // The page size of a database in WAL mode cannot change, and leaving the mode needs the file alone.
        log("The backup has another page size than the database, so the database leaves WAL mode for the restore.");
        await run(
            host,
            [binary, "-cmd", LOCK_WAIT, dbPath, "PRAGMA journal_mode=DELETE;"],
            "The backup has another page size than the database, so no app may have the database open. Stop the app that uses it and restore again",
        );
        result = await host.exec(argv);
    }
    if (result.code !== 0) throw new Error(`SQLite restore failed with code ${result.code}: ${problemOf(result)}`);
    if (result.stderr.trim()) log(`[SQLite Stderr]: ${result.stderr.trim()}`);
}

// LEGACY-FORMAT(read): Part of DatabaseAdapter.restore, which only older backups reach.
// restoreOne() wraps it, so move the body into restoreOne() when restore() leaves the interface.
export const restore: DatabaseAdapter["restore"] = async (config, sourcePath, host, onLog, onProgress) => {
    const startedAt = new Date();
    const logs: string[] = [];

    const log = (msg: string) => {
        logs.push(msg);
        if (onLog) onLog(msg);
    };

    try {
        if (!host) {
            throw new Error("SQLite adapter requires an execution host. Call it through withHost().");
        }

        // No restore writes over the own database of DBackup, also through a link that points there by now.
        const ownData = await ownDataRefusal("sqlite", config as Record<string, unknown>);
        if (ownData) throw new Error(ownData);

        const dbPath = config.path as string;
        const binary = await host.which((config.sqliteBinaryPath as string) || "sqlite3");
        const target: Target = { host, binary, dbPath, log };

        log(`Starting SQLite restore of ${dbPath}...`);

        // `.restore` reads from a path, so the backup file is staged onto the
        // execution host. On a direct host that is the original file, no copy.
        await host.stageInput(sourcePath, {}, async (stagedPath) => {
            await keepExisting(target);
            onProgress?.(50);
            await writeInto(target, stagedPath);
        });

        onProgress?.(100);
        log("Restore completed successfully.");

        return { success: true, logs, startedAt, completedAt: new Date() };
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        log(`Error during restore: ${message}`);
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
 * Where a restore of this source lands, given a target name from the restore dialog.
 *
 * A SQLite source is one file and its database name is that file's name, so a different
 * target name means a sibling file in the same directory. The same rule the classic restore
 * pipeline applies. A name that is not a plain filename is refused, since it would place
 * the file somewhere the source was never configured to write.
 */
export function resolveSqliteTargetPath(configPath: string, targetDbName: string | undefined, originalDbName: string | undefined): string {
    if (!targetDbName || targetDbName === originalDbName || targetDbName === path.basename(configPath)) {
        return configPath;
    }
    if (/[/\\]/.test(targetDbName) || targetDbName === "." || targetDbName === "..") {
        throw new Error(`Invalid SQLite target name '${targetDbName}': expected a file name without a directory`);
    }
    return path.join(path.dirname(configPath), targetDbName);
}

/** Restores a snapshot produced by dumpOne, thrown on failure as the archive restore expects. */
export const restoreOne: NonNullable<DatabaseAdapter["restoreOne"]> = async (
    config, filePath, targetDbName, host, onLog, onProgress, originalDbName
) => {
    const targetPath = resolveSqliteTargetPath(config.path as string, targetDbName, originalDbName);
    const result = await restore({ ...config, path: targetPath }, filePath, host, onLog, onProgress);
    if (!result.success) {
        throw new AdapterError("sqlite", "restore", result.error ?? "SQLite restore failed");
    }
};
