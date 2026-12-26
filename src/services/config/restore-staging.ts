/**
 * A copy of the database replaces the live one while DBackup is down: the copy is made ready and
 * laid beside the live database as `restore-pending.db`, DBackup ends, and on its next start
 * `scripts/apply-pending-restore.js` swaps the files before `prisma migrate deploy` brings an
 * older copy up to date. The database of now stays as `dbackup.db.before-restore`.
 */

import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type { PrismaClient } from "@prisma/client";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { restartSoon } from "@/lib/server/restart";
import { HOME_TENANT_ID } from "@/lib/tenant/home";
import { getDatabaseFilePath } from "@/services/system/database-service";
import { COPY_KEYS_SETTING, DROPPED_TABLES, openCopy, type CopyKeys } from "./database-copy";
import { rekeyCopy } from "./copy-rekey";
import { ValidationError } from "@/lib/logging/errors";
import { LEAVES_NO_ACCOUNT } from "./import-shape";

/** The name the swap script looks for beside the live database. */
export const PENDING_RESTORE_FILE = "restore-pending.db";

/** Who restored which file, written into the audit log of the copy, which is the one that stays. */
export interface RestoreRecord {
    actorName: string | null;
    fileName: string;
}

/**
 * Notes the restore in the audit log of the copy. The copy may come from an older version whose
 * tables lack columns of this one, like `tenantId` before tenants, which a write of the client
 * would name. So the entry is written raw with the columns the copy has, and the migrations at
 * the next start fill in the rest. Prisma keeps a date in SQLite as milliseconds, so the entry does too.
 */
async function noteRestore(copy: PrismaClient, record: RestoreRecord): Promise<void> {
    const present = new Set((await copy.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("AuditLog")`)).map((column) => column.name));
    const entry: Record<string, string | number | null> = {
        id: randomUUID(),
        action: AUDIT_ACTIONS.RESTORE,
        resource: AUDIT_RESOURCES.SYSTEM,
        actorName: record.actorName,
        details: JSON.stringify({ action: "config_restore", file: record.fileName, kind: "database" }),
        createdAt: Date.now(),
        // A restore concerns the platform, whose entries belong to the home tenant.
        tenantId: HOME_TENANT_ID,
    };
    const columns = Object.keys(entry).filter((column) => present.has(column));
    await copy.$executeRawUnsafe(
        `INSERT INTO "AuditLog" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        ...columns.map((column) => entry[column])
    );
}

/** A copy whose accounts hang off other rows, which no version of DBackup ever wrote. */
export const FOREIGN_SCHEMA = "The backup is no copy of a DBackup database, its accounts are tied to other rows. Restore a backup DBackup made.";

/**
 * Refuses a copy whose accounts go when another row goes. The schema of the copy becomes the schema
 * here, and no migration of DBackup ever let a delete cascade into `User`. A copy with such a link
 * would lose its accounts with the sign-ins a restore drops, or later in normal use, and DBackup
 * without an account takes the first sign-up again.
 */
async function assertAccountsStandAlone(copy: PrismaClient): Promise<void> {
    const links = await copy.$queryRawUnsafe<{ on_delete: string }[]>(`PRAGMA foreign_key_list("User")`);
    if (links.some((link) => String(link.on_delete).toUpperCase() === "CASCADE")) throw new ValidationError(FOREIGN_SCHEMA);
}

/**
 * Makes a copy ready to be the database here: encrypted for this DBackup, without sign-ins and
 * without anything that runs by itself. What it stages holds an account, counted after its last
 * write, never by what the copy showed before.
 *
 * @throws ValidationError for a copy that is left without an account, or whose accounts are tied to other rows.
 */
async function prepareCopy(file: string, keys: CopyKeys | null, record: RestoreRecord): Promise<void> {
    const copy = openCopy(file);
    try {
        // The schema of DBackup has no trigger or view. One in a copy would run in the database here.
        const extras = await copy.$queryRawUnsafe<{ type: string; name: string }[]>(`SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'view')`);
        for (const { type, name } of extras) await copy.$executeRawUnsafe(`DROP ${type === "view" ? "VIEW" : "TRIGGER"} IF EXISTS "${name.replace(/"/g, '""')}"`);

        await assertAccountsStandAlone(copy);
        if (keys) await rekeyCopy(copy, keys);
        await copy.$executeRawUnsafe(`DELETE FROM "SystemSetting" WHERE "key" = ?`, COPY_KEYS_SETTING);
        // An older copy can predate a cache table. Clear only existing tables; migrations
        // create missing tables at the next start. Do not ignore other cleanup failures.
        const tables = new Set((await copy.$queryRawUnsafe<{ name: string }[]>(`SELECT name FROM sqlite_master WHERE type = 'table'`)).map((table) => table.name));
        for (const table of DROPPED_TABLES) {
            if (tables.has(table)) await copy.$executeRawUnsafe(`DELETE FROM "${table}"`);
        }
        await noteRestore(copy, record);
        const [{ accounts }] = await copy.$queryRawUnsafe<{ accounts: bigint | number }[]>(`SELECT COUNT(*) AS accounts FROM "User"`);
        if (Number(accounts) === 0) throw new ValidationError(LEAVES_NO_ACCOUNT);
    } finally {
        await copy.$disconnect();
    }
}

/**
 * Lays a checked copy beside the live database and restarts DBackup, which takes it on its next
 * start. Everyone signs in again afterwards, with an account of the backup.
 */
export async function stageDatabaseRestore(file: string, keys: CopyKeys | null, record: RestoreRecord): Promise<void> {
    await prepareCopy(file, keys, record);
    const target = path.join(path.dirname(await getDatabaseFilePath()), PENDING_RESTORE_FILE);
    // The temp folder may lie on another disk than the database, so it is copied, then renamed.
    await fs.copyFile(file, `${target}.part`);
    await fs.rename(`${target}.part`, target);
    await fs.unlink(file).catch(() => undefined);
    restartSoon("A configuration restore waits for the restart");
}
