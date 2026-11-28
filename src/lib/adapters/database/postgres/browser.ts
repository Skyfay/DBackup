import type { ExecutionHost } from "@/lib/transport";
import { PostgresConfig } from "@/lib/adapters/definitions";
import { TableInfo, ColumnInfo, TableDataOptions, TableDataResult } from "@/lib/core/interfaces";
import { ValidationError } from "@/lib/logging/errors";
import { PSQL, buildConnectionArgs, catalogEnv, pgEnv, dbArg, sqlLiteral } from "./args";

/** Sanitize a PostgreSQL identifier for double-quote quoting. */
function escapePgIdentifier(name: string): string {
    return name.replace(/"/g, '""').replace(/\0/g, "");
}

/**
 * A string value as a whole SQL literal, in the `E''` form of `sqlLiteral`, so a backslash stays
 * inside it whatever `standard_conforming_strings` says. A NUL is dropped, no text holds one.
 */
function pgLiteral(value: string): string {
    return sqlLiteral(value.replace(/\0/g, ""));
}

/** The schemas whose tables the browser never lists or reads. */
const SYSTEM_SCHEMAS = "'pg_catalog', 'information_schema', 'pg_toast'";

const tablesQuery = (db: string) => `
    SELECT t.table_name, t.table_type,
        COALESCE(s.n_live_tup, 0) AS row_estimate,
        COALESCE(pg_total_relation_size(quote_ident(t.table_schema) || '.' || quote_ident(t.table_name)), 0) AS total_bytes
    FROM information_schema.tables t
    LEFT JOIN pg_stat_user_tables s ON s.schemaname = t.table_schema AND s.relname = t.table_name
    WHERE t.table_catalog = ${pgLiteral(db)}
      AND t.table_schema NOT IN (${SYSTEM_SCHEMAS})
    ORDER BY t.table_schema, t.table_name
`.trim();

const columnsQuery = (db: string, schema: string, table: string) => `
    SELECT column_name, data_type, is_nullable, CASE WHEN column_name IN (
        SELECT kcu.column_name FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
        WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_catalog = ${pgLiteral(db)}
          AND tc.table_schema = ${pgLiteral(schema)} AND tc.table_name = ${pgLiteral(table)}
    ) THEN 'PRI' ELSE '' END AS column_key, column_default
    FROM information_schema.columns
    WHERE table_catalog = ${pgLiteral(db)}
      AND table_schema = ${pgLiteral(schema)}
      AND table_name = ${pgLiteral(table)}
    ORDER BY ordinal_position
`.trim();

/**
 * The schema of the table a bare name means, the first in the search path of the session that has
 * it and otherwise the first by name, never a system schema. A bare name in a query would find
 * `pg_authid` or `pg_shadow` in `pg_catalog`, which the search path holds in front of every other
 * schema unless it names it, so a read always names the schema this answers.
 *
 * It runs with the search path of the database, which its owner may set, so every function, type
 * and operator in it is named in pg_catalog.
 */
const schemaQuery = (table: string) => `
    SELECT n.nspname FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) c.relnamespace
    WHERE c.relname OPERATOR(pg_catalog.=) ${pgLiteral(table)}::pg_catalog.name
      AND c.relkind OPERATOR(pg_catalog.=) ANY (ARRAY['r', 'v', 'm', 'p', 'f']::pg_catalog."char"[])
      AND NOT n.nspname OPERATOR(pg_catalog.=) ANY (ARRAY[${SYSTEM_SCHEMAS}]::pg_catalog.name[])
      AND pg_catalog.left(n.nspname::pg_catalog.text, 3) OPERATOR(pg_catalog.<>) 'pg_'
    ORDER BY pg_catalog.array_position(pg_catalog.current_schemas(false), n.nspname) NULLS LAST, n.nspname
    LIMIT 1
`.trim();

function parseTablesOutput(stdout: string): TableInfo[] {
    return stdout
        .split("\n")
        .map(l => l.trim())
        .filter(Boolean)
        .map(line => {
            const [name, rawType, rowStr, sizeStr] = line.split("\t");
            const type: TableInfo["type"] =
                rawType === "VIEW" ? "view" :
                rawType === "MATERIALIZED VIEW" ? "materialized_view" : "table";
            return {
                name,
                type,
                rowCount: parseInt(rowStr, 10) || 0,
                sizeInBytes: parseInt(sizeStr, 10) || 0,
            };
        });
}

function parseColumnsOutput(stdout: string): ColumnInfo[] {
    return stdout
        .split("\n")
        .map(l => l.trim())
        .filter(Boolean)
        .map(line => {
            const [name, dataType, isNullable, columnKey, defaultValue] = line.split("\t");
            return {
                name,
                dataType,
                nullable: isNullable === "YES",
                primaryKey: columnKey === "PRI",
                defaultValue: !defaultValue || defaultValue === "" ? undefined : defaultValue,
            };
        });
}

function parseDataRows(
    stdout: string,
    columns: ColumnInfo[]
): Record<string, unknown>[] {
    return stdout
        .split("\n")
        .map(l => l.trim())
        .filter(Boolean)
        .map(line => {
            const values = line.split("\t");
            const row: Record<string, unknown> = {};
            columns.forEach((col, i) => {
                const raw = values[i];
                row[col.name] = raw === undefined ? null : raw;
            });
            return row;
        });
}

export async function getTables(config: PostgresConfig, database: string, host: ExecutionHost): Promise<TableInfo[]> {
    const psql = await host.which(...PSQL);
    const result = await host.exec(
        [psql, ...buildConnectionArgs(config), "-d", dbArg(database), "-t", "-A", "-F", "\t", "-c", tablesQuery(database)],
        // Names only the catalog, so no object of the owner of the database runs in the session of the login.
        { env: catalogEnv(config.password) },
    );
    if (result.code !== 0) {
        throw new Error(`Failed to list tables: ${result.stderr.trim()}`);
    }
    return parseTablesOutput(result.stdout);
}

export async function getTableData(
    config: PostgresConfig,
    options: TableDataOptions,
    host: ExecutionHost,
): Promise<TableDataResult> {
    const { database, table, page, pageSize, sortBy, sortDir, search, searchColumn, matchMode } = options;
    const offset = (page - 1) * pageSize;

    const psql = await host.which(...PSQL);
    const base = [psql, ...buildConnectionArgs(config), "-d", dbArg(database), "-t", "-A", "-F", "\t"];
    const env = pgEnv(config.password);
    // The columns query names only the catalog, see `getTables`.
    const catalog = catalogEnv(config.password);

    const schemaResult = await host.exec([...base, "-c", schemaQuery(table)], { env });
    if (schemaResult.code !== 0) throw new Error(`Schema lookup failed: ${schemaResult.stderr.trim()}`);
    const schema = schemaResult.stdout.trim();
    if (!schema) throw new ValidationError("This table does not exist in the database.", { field: "table" });

    // The table is named with its schema, so a bare name never reaches one of pg_catalog. Every
    // function, type and operator is named in pg_catalog, so one of the owner of the database by
    // the same name earlier in the search path never runs in the session of the login.
    const tblId = `"${escapePgIdentifier(schema)}"."${escapePgIdentifier(table)}"`;
    const column = (name: string) => `"${escapePgIdentifier(name)}"::pg_catalog.text`;
    const whereClause = (search && searchColumn)
        ? matchMode === "equals"
            ? ` WHERE ${column(searchColumn)} OPERATOR(pg_catalog.=) ${pgLiteral(search)}`
            : matchMode === "starts"
            ? ` WHERE ${column(searchColumn)} OPERATOR(pg_catalog.~~*) ${pgLiteral(`${search}%`)}`
            : matchMode === "ends"
            ? ` WHERE ${column(searchColumn)} OPERATOR(pg_catalog.~~*) ${pgLiteral(`%${search}`)}`
            : ` WHERE ${column(searchColumn)} OPERATOR(pg_catalog.~~*) ${pgLiteral(`%${search}%`)}`
        : "";
    const sortClause = sortBy
        ? ` ORDER BY "${escapePgIdentifier(sortBy)}" ${sortDir === "desc" ? "DESC" : "ASC"} NULLS LAST`
        : "";

    const colQuery = columnsQuery(database, schema, table);
    const countQuery = `SELECT pg_catalog.COUNT(*) FROM ${tblId}${whereClause}`;
    const dataQuery = `SELECT * FROM ${tblId}${whereClause}${sortClause} LIMIT ${pageSize} OFFSET ${offset}`;

    // Three concurrent queries. Over SSH each one is a separate channel, which
    // the transport caps so a wide fan-out cannot exhaust the server session limit.
    const [colResult, countResult, dataResult] = await Promise.all([
        host.exec([...base, "-c", colQuery], { env: catalog }),
        host.exec([...base, "-c", countQuery], { env }),
        host.exec([...base, "-c", dataQuery], { env }),
    ]);

    if (colResult.code !== 0) throw new Error(`Column query failed: ${colResult.stderr.trim()}`);
    if (countResult.code !== 0) throw new Error(`Count query failed: ${countResult.stderr.trim()}`);
    if (dataResult.code !== 0) throw new Error(`Data query failed: ${dataResult.stderr.trim()}`);

    const columns = parseColumnsOutput(colResult.stdout);
    const totalCount = parseInt(countResult.stdout.trim(), 10) || 0;
    const rows = parseDataRows(dataResult.stdout, columns);
    return { rows, totalCount, columns };
}
