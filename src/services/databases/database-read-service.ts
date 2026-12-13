/**
 * Asks a database server what it holds right now: its databases, the tables of one and the rows
 * of a table. A request names a saved source, or brings the adapter and the config of a form.
 * Unlike the cached lists of `database-list-service.ts`, every call here reaches the server.
 *
 * A config of a form is for someone who may change connections of its kind, which the route
 * checks. It runs without the program a request names, see `formConfig`.
 */

import type { AdapterConfig } from "@prisma/client";
import prisma from "@/lib/prisma";
import { registerAdapters } from "@/lib/adapters";
import { mayReachHost, overlayCredentialsOnConfig, resolveAdapterConfig, withoutBinaryPaths } from "@/lib/adapters/config-resolver";
import { hostLocalReason } from "@/lib/adapters/host-local";
import { ValidationError } from "@/lib/logging/errors";
import type { DatabaseAdapter, DatabaseInfo, TableDataOptions, TableDataResult, TableInfo } from "@/lib/core/interfaces";
import { registry } from "@/lib/core/registry";
import { withHost, type ExecutionHost } from "@/lib/transport";
import { answerOf } from "@/lib/adapters/adapter-answer";

registerAdapters();

/** A saved source by its id, or the adapter and the plain config of a form. */
export type DatabaseTarget = { sourceId: string } | { adapterId: string; config: unknown };

/** Why a read never reached the server: the saved source does not exist, no adapter has the id, or the adapter cannot do it. */
export type ReadRefusal = "source-missing" | "adapter-missing" | "unsupported";

/** The stats also refuse a request that names neither a source nor an adapter with its config. */
export type StatsRefusal = ReadRefusal | "incomplete";

export type ReadOutcome<T, R extends string = ReadRefusal> = { ok: true; value: T } | { ok: false; reason: R };

/** What the tables and rows of a saved connection to the server of DBackup answer anyone but a platform admin with a session. */
export const HOST_LOCAL_BROWSE_REFUSAL = "This connection reaches the server DBackup runs on, so only a platform admin browses its tables.";

const refused = <R extends string>(reason: R): { ok: false; reason: R } => ({ ok: false, reason });

/** The databases of a saved source, none when its adapter cannot list them. */
export async function listSourceDatabases(source: AdapterConfig): Promise<string[]> {
    const adapter = registry.get(source.adapterId) as DatabaseAdapter | undefined;
    if (!adapter?.getDatabases) return [];
    const listDatabases = adapter.getDatabases;

    const config = await resolveAdapterConfig(source);
    // What the server says goes back to the picker, a failure of DBackup itself does not.
    return answerOf(source.adapterId, "list databases", () => withHost(adapter, config, (host) => listDatabases(config, host)));
}

export interface DatabaseStatsInput {
    sourceId?: string;
    adapterId?: string;
    config?: unknown;
}

export interface DatabaseStats {
    databases: DatabaseInfo[];
    serverVersion?: string;
    serverEdition?: string;
}

/**
 * The databases of a server with their size and table count, and the version of the server.
 * A saved source is only read when the request brings no config of its own.
 */
export async function readDatabaseStats(input: DatabaseStatsInput): Promise<ReadOutcome<DatabaseStats, StatsRefusal>> {
    let adapterId = input.adapterId;
    let config = input.config;
    if (input.sourceId && !input.config) {
        const source = await prisma.adapterConfig.findUnique({ where: { id: input.sourceId } });
        if (!source) return refused("source-missing");
        adapterId = source.adapterId;
        config = await resolveAdapterConfig(source);
    }
    if (!adapterId || !config) return refused("incomplete");
    if (input.config) config = await formConfig(adapterId, input.config);

    const adapter = registry.get(adapterId) as DatabaseAdapter | undefined;
    if (!adapter) return refused("adapter-missing");

    const withStats = adapter.getDatabasesWithStats;
    const listNames = adapter.getDatabases;
    if (!withStats && !listNames) return refused("unsupported");

    const statsConfig = config;
    let serverVersion: string | undefined;
    let serverEdition: string | undefined;

    // One host for the whole request: listing the databases and probing the version used to
    // open two connections to the same machine.
    // What the server says goes back to the caller, a failure of DBackup itself does not.
    const databases: DatabaseInfo[] = await answerOf(adapterId, "read database stats", () => withHost(adapter, statsConfig, async (host) => {
        const listed = withStats
            ? await withStats(statsConfig, host)
            : (await listNames!(statsConfig, host)).map((name) => ({ name }));

        if (adapter.test) {
            try {
                const testResult = await adapter.test(statsConfig, host) as { success: boolean; version?: string; edition?: string };
                if (testResult.success) {
                    serverVersion = testResult.version;
                    serverEdition = testResult.edition;
                }
            } catch {
                // The version is a nice to have, the list is what was asked for.
            }
        }

        return listed;
    }));

    return { ok: true, value: { databases, serverVersion, serverEdition } };
}

/** The tables or collections of one database. */
export async function listTables(target: DatabaseTarget, database: string): Promise<ReadOutcome<TableInfo[]>> {
    const resolved = await resolveTarget(target);
    if (!resolved.ok) return resolved;
    const { adapter, config } = resolved.value;

    const getTables = adapter.getTables;
    if (!getTables) return refused("unsupported");

    const tables = await answerOf(adapter.id, "list tables", () => withHost(adapter, config, async (host) => {
        await assertListedDatabase(adapter, config, database, host);
        return getTables(config, database, host);
    }));
    return { ok: true, value: tables };
}

/** One page of the rows of a table or collection. */
export async function readTableData(target: DatabaseTarget, options: TableDataOptions): Promise<ReadOutcome<TableDataResult>> {
    const resolved = await resolveTarget(target);
    if (!resolved.ok) return resolved;
    const { adapter, config } = resolved.value;

    const getTableData = adapter.getTableData;
    if (!getTableData) return refused("unsupported");

    const result = await answerOf(adapter.id, "read table data", () => withHost(adapter, config, async (host) => {
        await assertListedDatabase(adapter, config, options.database, host);
        await assertListedTable(adapter, config, options.database, options.table, host);
        return getTableData(config, options, host);
    }));
    return { ok: true, value: result };
}

/**
 * Refuses a database the adapter does not list. A read takes the name from the request and runs it
 * with the login of the source, which often reads every database of the server, the system ones
 * too, like `mysql` with the password hashes of every account. The explorer leaves those out, so a
 * read stays inside what it lists, the way `getDatabases` answers.
 *
 * @throws ValidationError for a database the adapter does not list.
 */
async function assertListedDatabase(adapter: DatabaseAdapter, config: unknown, database: string, host: ExecutionHost): Promise<void> {
    if (!adapter.getDatabases) return;
    const databases = await adapter.getDatabases(config, host);
    if (!databases.includes(database)) {
        throw new ValidationError("This database is not one the connection lists.", { field: "database" });
    }
}

/**
 * Refuses a table the adapter does not list for the database, like a table of a system schema such
 * as `pg_catalog.pg_authid` that a bare name would reach.
 *
 * @throws ValidationError for a table the adapter does not list.
 */
async function assertListedTable(adapter: DatabaseAdapter, config: unknown, database: string, table: string, host: ExecutionHost): Promise<void> {
    if (!adapter.getTables) return;
    const tables = await adapter.getTables(config, database, host);
    if (!tables.some((listed) => listed.name === table)) {
        throw new ValidationError("This table does not exist in the database.", { field: "table" });
    }
}

/**
 * The config of a form as a read runs it: without a path to a program like `sqliteBinaryPath`, so
 * a read never runs a program the request picked, and never on the server DBackup runs on while a
 * customer, All tenants or an account of no tenant asks.
 */
async function formConfig(adapterId: string, submitted: unknown): Promise<Record<string, unknown>> {
    const config = withoutBinaryPaths(submitted && typeof submitted === "object" ? (submitted as Record<string, unknown>) : {});
    // With the reach policy of the tenant on it, like every other config of a form, so the tools
    // dial a checked address and a name that answers otherwise later reaches no blocked address.
    return overlayCredentialsOnConfig(adapterId, config, null, null);
}

/** The adapter a target reads with and its config in plain text, with the logins of a saved source on top. */
async function resolveTarget(target: DatabaseTarget): Promise<ReadOutcome<{ adapter: DatabaseAdapter; config: unknown }>> {
    let adapterId: string;
    let config: unknown;
    if ("sourceId" in target) {
        const source = await prisma.adapterConfig.findUnique({ where: { id: target.sourceId } });
        if (!source) return refused("source-missing");
        adapterId = source.adapterId;
        const stored = await resolveAdapterConfig(source);
        // A job reads such a source for whoever picks it. Here the reader writes the question, and
        // the program that answers it runs on the server of DBackup, like the form of such a connection.
        if (hostLocalReason(adapterId, stored as Record<string, unknown>) && !(await mayReachHost())) {
            throw new ValidationError(HOST_LOCAL_BROWSE_REFUSAL);
        }
        config = stored;
    } else {
        adapterId = target.adapterId;
        config = await formConfig(adapterId, target.config);
    }

    const adapter = registry.get(adapterId) as DatabaseAdapter | undefined;
    if (!adapter) return refused("adapter-missing");
    return { ok: true, value: { adapter, config } };
}
