/**
 * The offer "Back up the new file from now on" of the restore page: a new file a restore wrote is
 * added to the connection once the restore is done. A file that was there before is not, it may
 * belong to something else. Only for a caller who may change the connection, which
 * `planFileTargets` checked before the start. It goes through the ordinary edit of a connection,
 * with every check and the audit entry of one.
 */

import prisma from "@/lib/prisma";
import { decryptConfig } from "@/lib/crypto";
import { nameSqliteFiles, sqliteDatabases, sqliteFileName } from "@/lib/adapters/database/sqlite/databases";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { auditService } from "@/services/audit-service";
import type { FileTarget } from "./file-targets";
import type { RestoreInput } from "./types";

const svcLog = logger.child({ service: "RestoreAddedFile" });

type Config = Record<string, unknown>;

/** The config of a SQLite or Firebird connection with one more file, named like the form names it. */
export function withAddedFile(engine: string, config: Config, path: string): { config: Config; name: string } {
    if (engine === "sqlite") {
        const saved = sqliteDatabases(config);
        const databases = nameSqliteFiles([...saved, { name: "", path }], saved);
        const { path: _single, ...rest } = config;
        return { config: { ...rest, databases }, name: databases[databases.length - 1].name };
    }
    const saved = Array.isArray(config.databases) ? config.databases as { name: string; path: string }[] : [];
    const taken = new Set(saved.map((entry) => entry.name));
    const own = sqliteFileName(path).replace(/(.)\.[^.]+$/, "$1");
    let name = own;
    for (let number = 2; taken.has(name); number++) name = `${own}-${number}`;
    return { config: { ...config, databases: [...saved, { name, path }] }, name };
}

/**
 * Adds a file the restore just wrote to its connection, when the request asked for it. The data is
 * restored by then, so a failure only leaves a line in the log of the run.
 */
export async function addRestoredFile(input: RestoreInput, target: FileTarget, log: (message: string, level?: "info" | "success" | "warning") => void): Promise<void> {
    if (!input.addToConnection || target.state === "saved" || target.state === "unsaved" || !input.targetSourceId) return;
    try {
        // Loaded here, so a restore that adds nothing never loads the edit of connections.
        const { updateAdapter } = await import("@/services/adapters/adapter-update");
        const row = await prisma.adapterConfig.findUnique({ where: { id: input.targetSourceId } });
        if (!row) return;
        const added = withAddedFile(row.adapterId, decryptConfig(JSON.parse(row.config)) as Config, target.path);
        const result = await updateAdapter(row.id, { config: added.config });
        if (!result) return;
        const userId = input.caller?.userId;
        if (userId) {
            await auditService.logFor(
                { userId, authMethod: input.caller?.authMethod ?? "session", apiKeyId: input.caller?.apiKeyId },
                AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.ADAPTER, { name: row.name, changes: result.changes }, row.id, { tenantId: row.tenantId }
            );
        }
        log(`Added ${target.path} to ${row.name} as ${added.name}. A job that backs up every database of it includes it from now on.`, "success");
    } catch (error: unknown) {
        svcLog.warn("A restored file could not be added to its connection", { sourceId: input.targetSourceId }, wrapError(error));
        log(`${target.path} is restored, but it could not be added to the connection. Add it in the settings of the connection to back it up.`, "warning");
    }
}
