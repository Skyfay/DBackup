import { describe, it, expect } from "vitest";
import { ValidationError } from "@/lib/logging/errors";

import { createFakeHost, type FakeHost } from "@/lib/testing/fake-host";
import { getTables, getTableData } from "@/lib/adapters/database/postgres/browser";
import type { HostKind } from "@/lib/transport/types";

/**
 * One code path now serves both connection modes, so one table of expectations
 * covers them and the assertions are on argument lists rather than on strings
 * assembled for a shell.
 */

const baseConfig = {
    host: "db.internal",
    port: 5432,
    user: "postgres",
    password: "secret",
    database: "shop",
};

/** The SQL passed after -c for a recorded exec call. */
function queryOf(argv: string[]): string | undefined {
    const i = argv.indexOf("-c");
    return i === -1 ? undefined : argv[i + 1];
}

function hostWith(
    kind: HostKind,
    responses: { tables?: string; columns?: string; count?: string; data?: string; schema?: string },
): FakeHost {
    return createFakeHost({
        kind,
        onExec: (argv) => {
            const query = queryOf(argv) ?? "";
            if (query.includes("pg_catalog.pg_namespace")) return { stdout: responses.schema ?? "public\n" };
            if (query.includes("information_schema.columns")) return { stdout: responses.columns ?? "" };
            if (query.includes("COUNT(*)")) return { stdout: responses.count ?? "" };
            if (query.includes("pg_tables") || query.includes("table_type")) return { stdout: responses.tables ?? "" };
            return { stdout: responses.data ?? "" };
        },
    });
}

describe.each<HostKind>(["direct", "ssh"])("PostgreSQL browser over a %s host", (kind) => {
    describe("getTables()", () => {
        it("parses the table listing", async () => {
            const host = hostWith(kind, { tables: "users\tBASE TABLE\t42\t8192\n" });
            const result = await getTables(baseConfig as never, "shop", host);

            expect(result).toHaveLength(1);
            expect(result[0]).toMatchObject({ name: "users", type: "table", rowCount: 42, sizeInBytes: 8192 });
        });

        it("returns nothing for blank output", async () => {
            const host = hostWith(kind, { tables: "" });
            expect(await getTables(baseConfig as never, "shop", host)).toEqual([]);
        });

        it("connects to the database being browsed", async () => {
            const host = hostWith(kind, { tables: "" });
            await getTables(baseConfig as never, "otherdb", host);

            const argv = host.calls.exec[0];
            expect(argv[argv.indexOf("-d") + 1]).toBe("dbname='otherdb'");
            expect(argv[argv.indexOf("-h") + 1]).toBe("db.internal");
            expect(argv[argv.indexOf("-p") + 1]).toBe("5432");
            expect(argv[argv.indexOf("-U") + 1]).toBe("postgres");
        });

        it("reports a failing query instead of returning an empty list", async () => {
            const host = createFakeHost({ kind, onExec: () => ({ code: 1, stderr: "permission denied" }) });
            await expect(getTables(baseConfig as never, "shop", host))
                .rejects.toThrow(/Failed to list tables.*permission denied/);
        });
    });

    describe("getTableData()", () => {
        const options = { database: "shop", table: "users", page: 1, pageSize: 10 };

        it("returns rows, total count and columns", async () => {
            const host = hostWith(kind, {
                columns: "id\tinteger\tNO\t\n",
                count: "2\n",
                data: "1\n2\n",
            });

            const result = await getTableData(baseConfig as never, options as never, host);

            expect(result.totalCount).toBe(2);
            expect(result.columns.length).toBeGreaterThan(0);
            expect(result.rows).toHaveLength(2);
        });

        it("puts the sort clause in the data query", async () => {
            const host = hostWith(kind, { columns: "", count: "0\n", data: "" });
            await getTableData(
                baseConfig as never,
                { ...options, sortBy: "name", sortDir: "desc" } as never,
                host,
            );

            const dataQuery = host.calls.exec.map(queryOf).find(q => q?.startsWith("SELECT * FROM"));
            expect(dataQuery).toContain('ORDER BY "name" DESC NULLS LAST');
        });

        it("surfaces which of the three queries failed", async () => {
            const host = createFakeHost({
                kind,
                onExec: (argv) => queryOf(argv)?.includes("COUNT(*)")
                    ? { code: 1, stderr: "boom" }
                    : { stdout: queryOf(argv)?.includes("pg_catalog.pg_namespace") ? "public\n" : "" },
            });

            await expect(getTableData(baseConfig as never, options as never, host))
                .rejects.toThrow(/Count query failed: boom/);
        });
    });

    describe("SQL escaping", () => {
        it("doubles quotes in the table identifier", async () => {
            const host = hostWith(kind, { columns: "", count: "0\n", data: "" });
            await getTableData(
                baseConfig as never,
                { database: "shop", table: 'we"ird', page: 1, pageSize: 10 } as never,
                host,
            );

            const dataQuery = host.calls.exec.map(queryOf).find(q => q?.startsWith("SELECT * FROM"));
            expect(dataQuery).toContain('"public"."we""ird"');
        });

        it("doubles single quotes in a search value", async () => {
            const host = hostWith(kind, { columns: "", count: "0\n", data: "" });
            await getTableData(
                baseConfig as never,
                { database: "shop", table: "users", page: 1, pageSize: 10, search: "o'reilly", searchColumn: "name", matchMode: "equals" } as never,
                host,
            );

            const dataQuery = host.calls.exec.map(queryOf).find(q => q?.startsWith("SELECT * FROM"));
            expect(dataQuery).toContain("''");
        });

        it("writes values as E'' literals, so a backslash stays inside without standard_conforming_strings", async () => {
            const host = hostWith(kind, { columns: "", count: "0\n", data: "" });
            await getTableData(
                baseConfig as never,
                { database: "sh\\op", table: "us'ers", page: 1, pageSize: 10, search: "a\\' OR 1=1 --", searchColumn: "name", matchMode: "contains" } as never,
                host,
            );

            const queries = host.calls.exec.map(queryOf);
            const columnsQuery = queries.find(q => q?.includes("information_schema.columns"));
            const dataQuery = queries.find(q => q?.startsWith("SELECT * FROM"));
            expect(columnsQuery).toContain("table_catalog = E'sh\\\\op'");
            expect(columnsQuery).toContain("table_name = E'us''ers'");
            expect(dataQuery).toContain("OPERATOR(pg_catalog.~~*) E'%a\\\\'' OR 1=1 --%'");
        });
    });
});

describe("PostgreSQL browser against the objects of the owner of a database", () => {
    it("reads the catalog with the search path pinned and names every function, type and operator in pg_catalog", async () => {
        const seen: { query: string; options?: string }[] = [];
        const host = createFakeHost({
            onExec: (argv, options) => {
                const query = queryOf(argv) ?? "";
                seen.push({ query, options: options?.env?.PGOPTIONS });
                if (query.includes("pg_catalog.pg_namespace")) return { stdout: "public\n" };
                return { stdout: query.includes("COUNT(*)") ? "0\n" : "" };
            },
        });
        await getTables(baseConfig as never, "shop", host);
        await getTableData(baseConfig as never, { database: "shop", table: "users", page: 1, pageSize: 10, search: "a", searchColumn: "name", matchMode: "equals" } as never, host);

        const of = (part: string) => seen.find((call) => call.query.includes(part))!;
        expect(of("table_type").options).toBe("-c search_path=pg_catalog,pg_temp");
        expect(of("information_schema.columns").options).toBe("-c search_path=pg_catalog,pg_temp");
        // The schema of the table is found by the search path of the database.
        expect(of("pg_catalog.pg_namespace").options).toBeUndefined();
        expect(of("pg_catalog.pg_namespace").query).toContain("pg_catalog.current_schemas(false)");
        expect(of("COUNT(*)").options).toBeUndefined();
        expect(of("COUNT(*)").query).toContain("pg_catalog.COUNT(*)");
        expect(of("SELECT * FROM").query).toContain(`"name"::pg_catalog.text OPERATOR(pg_catalog.=) E'a'`);
    });
});

describe("PostgreSQL browser transport handling", () => {
    it("passes the password through the environment, never through argv", async () => {
        for (const kind of ["direct", "ssh"] as HostKind[]) {
            const host = hostWith(kind, { tables: "" });
            await getTables(baseConfig as never, "shop", host);

            expect(host.calls.exec[0].join(" ")).not.toContain("secret");
        }
    });
});

describe("PostgreSQL browser and the tables of pg_catalog", () => {
    const options = { database: "shop", table: "pg_authid", page: 1, pageSize: 10, search: "SCRAM", searchColumn: "rolpassword", matchMode: "starts" };

    it("never reads a bare name, which would reach pg_catalog in front of every other schema", async () => {
        const host = hostWith("direct", { schema: "app\n", columns: "", count: "0\n", data: "" });
        await getTableData(baseConfig as never, options as never, host);

        const queries = host.calls.exec.map(queryOf);
        expect(queries.find((q) => q?.includes("COUNT(*)"))).toContain('FROM "app"."pg_authid"');
        expect(queries.find((q) => q?.startsWith("SELECT * FROM"))).toContain('FROM "app"."pg_authid"');
        expect(queries.find((q) => q?.includes("information_schema.columns"))).toContain("table_schema = E'app'");
    });

    it("looks for the schema outside pg_catalog, information_schema and every pg_ schema", async () => {
        const host = hostWith("direct", { columns: "", count: "0\n", data: "" });
        await getTableData(baseConfig as never, options as never, host);

        const lookup = host.calls.exec.map(queryOf).find((q) => q?.includes("pg_catalog.pg_namespace"))!;
        expect(lookup).toContain("ARRAY['pg_catalog', 'information_schema', 'pg_toast']");
        expect(lookup).toContain("pg_catalog.left(n.nspname::pg_catalog.text, 3) OPERATOR(pg_catalog.<>) 'pg_'");
    });

    it("refuses a table no other schema has before the count or the rows run", async () => {
        const host = hostWith("direct", { schema: "", columns: "", count: "16\n", data: "" });

        await expect(getTableData(baseConfig as never, options as never, host)).rejects.toBeInstanceOf(ValidationError);
        expect(host.calls.exec.map(queryOf).some((q) => q?.includes("COUNT(*)"))).toBe(false);
    });
});
