import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import type { AuthContext } from "@/lib/auth/access-control";
import { assertMayReadFormConfig } from "@/lib/auth/form-config-access";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { auditService } from "@/services/audit-service";
import { connectionPlace } from "@/services/audit/record-names";
import { listTables, readDatabaseStats, readTableData, type StatsRefusal } from "@/services/databases/database-read-service";
import { logDatabasesRead } from "@/services/databases/databases-read-audit";
import { apiRoute, refuse } from "../api-route";

registerAdapters();

const MAX_PAGE_SIZE = 200;

/** A saved source, or the config of a form, which needs the right to change connections of its kind, see `assertMayReadFormConfig`. */
const SourceSchema = z.union([
    z.object({ sourceId: z.string().min(1) }),
    z.object({ adapterId: z.string().min(1), config: z.record(z.string(), z.unknown()) }),
]);
type Source = z.output<typeof SourceSchema>;

const TableSchema = z.object({
    database: z.string().min(1),
    table: z.string().min(1),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
    search: z.string().optional(),
    searchColumn: z.string().optional(),
    matchMode: z.enum(["contains", "equals", "starts", "ends"]).optional(),
    sortBy: z.string().optional(),
    sortDir: z.enum(["asc", "desc"]).optional(),
});

/** What a read that never reached the server answers. One the adapter cannot do is no error of the request. */
function unread(reason: StatsRefusal, unsupported: string): Response {
    if (reason === "unsupported") return Response.json({ success: false, message: unsupported });
    return reason === "incomplete" ? refuse(400, "Missing adapterId/config or sourceId") : refuse(404, reason === "source-missing" ? "Source not found" : "Adapter not found");
}

/** The source of a body for the service, once the caller may read by the config of a form. */
function targetOf(ctx: AuthContext, body: Source): Source {
    if ("sourceId" in body) return { sourceId: body.sourceId };
    assertMayReadFormConfig(ctx, body.adapterId);
    return { adapterId: body.adapterId, config: body.config };
}

/**
 * What someone read of a server goes into the log, named by the source, or the type of a form not
 * saved yet, in the log of the tenant of the source, also from All tenants, where no tenant runs.
 */
async function logRead(ctx: AuthContext, target: Source, details: { action: string; database: string; table?: string; page?: number }): Promise<void> {
    const source = "sourceId" in target ? await connectionPlace(target.sourceId) : null;
    await auditService.logFor(ctx, AUDIT_ACTIONS.EXPORT, AUDIT_RESOURCES.SOURCE, {
        ...details,
        name: source?.name ?? ("adapterId" in target ? target.adapterId : null),
    }, "sourceId" in target ? target.sourceId : undefined, { tenantId: source?.tenantId });
}

/** What lies on a database server: its databases, their tables and the rows of a table. */
export function databaseBrowserRoutes(app: FastifyInstance): void {
    /** The databases with their size and number of tables. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/database-stats",
        requires: PERMISSIONS.SOURCES.VIEW,
        body: z.object({ adapterId: z.string().nullish(), config: z.record(z.string(), z.unknown()).nullish(), sourceId: z.string().nullish() }),
        failure: "The databases could not be read. The log of DBackup has the details.",
        showsAdapterErrors: true,
        handler: async ({ ctx, body }) => {
            const input = { adapterId: body.adapterId ?? undefined, config: body.config ?? undefined, sourceId: body.sourceId ?? undefined };
            // The service runs a config that comes along in place of the saved source.
            if (input.config) {
                if (!input.adapterId) return unread("incomplete", "");
                assertMayReadFormConfig(ctx, input.adapterId);
            }
            let outcome: Awaited<ReturnType<typeof readDatabaseStats>>;
            try {
                outcome = await readDatabaseStats(input);
            } catch (error: unknown) {
                // The read ran and the server did not answer, which the log keeps like a test of a connection.
                await logDatabasesRead(ctx, input, false);
                throw error;
            }
            // A read that never reached the server writes nothing.
            if (!outcome.ok) return unread(outcome.reason, "This adapter does not support listing databases.");
            await logDatabasesRead(ctx, input, true);
            const { databases, serverVersion, serverEdition } = outcome.value;
            return Response.json({ success: true, databases, serverVersion, serverEdition });
        },
    });

    /** The tables or collections of a database. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/database-tables",
        requires: PERMISSIONS.SOURCES.READ,
        body: z.intersection(SourceSchema, z.object({ database: z.string().min(1) })),
        invalid: "Invalid request body",
        failure: "The tables could not be listed. The log of DBackup has the details.",
        showsAdapterErrors: true,
        handler: async ({ ctx, body }) => {
            const target = targetOf(ctx, body);
            const outcome = await listTables(target, body.database);
            if (!outcome.ok) return unread(outcome.reason, "This adapter does not support listing tables.");
            await logRead(ctx, target, { action: "table_list", database: body.database });
            return Response.json({ success: true, tables: outcome.value });
        },
    });

    /** One page of the rows of a table or a collection. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/database-table-data",
        requires: PERMISSIONS.SOURCES.READ,
        body: z.intersection(SourceSchema, TableSchema),
        invalid: (error) => Response.json({ success: false, error: "Invalid request body", message: "Invalid request body", errors: z.flattenError(error) }, { status: 400 }),
        failure: "The rows could not be read. The log of DBackup has the details.",
        showsAdapterErrors: true,
        handler: async ({ ctx, body }) => {
            const target = targetOf(ctx, body);
            const { database, table, page, pageSize, search, searchColumn, matchMode, sortBy, sortDir } = body;
            const outcome = await readTableData(target, { database, table, page, pageSize, search, searchColumn, matchMode, sortBy, sortDir });
            if (!outcome.ok) return unread(outcome.reason, "This adapter does not support reading table data.");
            await logRead(ctx, target, { action: "table_data", database, table, page });
            return Response.json({ success: true, ...outcome.value });
        },
    });
}
