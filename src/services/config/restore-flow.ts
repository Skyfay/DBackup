/**
 * A configuration restore in two steps: the backup is opened and checked and the person sees what
 * it holds, then Restore starts it. A copy of the database replaces everything and restarts
 * DBackup, a file of an older version is imported as a whole.
 */

import { promises as fs } from "fs";
import { assertBackupPath } from "@/lib/tenant/storage-view";
import path from "path";
import { randomUUID } from "crypto";
import prisma from "@/lib/prisma";
import { registerAdapters } from "@/lib/adapters";
import { registry } from "@/lib/core/registry";
import { isShared, openRow } from "@/services/sharing/destination-access";
import { privateTempPath, restrictFile, PRIVATE_FILE_MODE } from "@/lib/private-temp-dir";
import { ValidationError } from "@/lib/logging/errors";
import { STORAGE_ROLES } from "@/lib/core/storage-roles";
import { runAsSystem, runAsTenant } from "@/lib/tenant/context";
import { HOME_TENANT_ID } from "@/lib/tenant/home";
import type { AppConfigurationBackup, RestorePreview } from "@/lib/types/config-backup";
import type { KeyOverride } from "@/services/backup/key-resolution";
import { inspectDatabaseCopy, isDatabaseCopy, previewOfJson } from "./copy-inspect";
import { importConfiguration } from "./import";
import { LEAVES_NO_ACCOUNT } from "./import-shape";
import { isStoredEncrypted, openBackupFile, UNENCRYPTED_AT_DESTINATION } from "./open-backup";
import { holdRestore, peekRestore, takeRestore, type RestoreOwner } from "./pending-restores";
import { stageDatabaseRestore } from "./restore-staging";
import { beginDatabaseMaintenance, endDatabaseMaintenance } from "@/lib/server/database-maintenance";
import { SYSTEM_TASKS } from "@/services/system/system-task-definitions";
import { logger } from "@/lib/logging/logger";
const log = logger.child({ module: "ConfigRestore" });

export type { RestoreOwner } from "./pending-restores";

export interface ConfigUpload {
    /** The configuration backup itself. */
    backup: File;
    /** The .meta.json beside it, needed for an encrypted file. */
    meta?: File | null;
    /** A key typed into the recovery dialog, as hex. */
    keyHex?: string | null;
    /** A key of the Vault picked in the recovery dialog. */
    profileId?: string | null;
}

/** A backup that is checked and waits for Restore. */
export interface CheckedRestore {
    token: string;
    fileName: string;
    preview: RestorePreview;
}

export type AppliedRestore = { fileName: string } & ({ kind: "database" } | { kind: "json"; notes: string[] });

/** The key the person gave in the recovery dialog, typed or picked from the Vault. */
export function keyOverride(keyHex?: string | null, profileId?: string | null): KeyOverride | undefined {
    if (keyHex) return { rawKeyHex: keyHex };
    return profileId ? { profileId } : undefined;
}

/**
 * Writes an upload to the private temp folder, since a plain backup holds every secret. Only its
 * base name is kept, which tells how it is stored.
 */
async function toTempFile(file: File): Promise<string> {
    const target = await privateTempPath(`upload_restore_${randomUUID()}_${path.basename(file.name)}`);
    await fs.writeFile(target, Buffer.from(await file.arrayBuffer()), { flag: "wx", mode: PRIVATE_FILE_MODE });
    return target;
}

async function readJson(file: string): Promise<AppConfigurationBackup> {
    try {
        const data = JSON.parse(await fs.readFile(file, "utf8")) as AppConfigurationBackup;
        if (data?.metadata?.version) return data;
    } catch {
        // Told below in words the person can act on.
    }
    throw new ValidationError("The file is no configuration backup of DBackup.");
}

/**
 * A restore that brings back no account. A copy replaces every account, so it would leave DBackup
 * without one and open the first sign-up again, in a database whoever made the copy wrote. On the
 * sign-up page a file of an older version does the same. In Settings such a file only adds to the
 * accounts there, so an older file without users still restores.
 *
 * The count of the uploaded file only refuses early. What decides is what the restore leaves
 * behind: `prepareCopy` counts the accounts of the copy it stages, and `importConfiguration` those
 * left at the end of its transaction, since a file can lose the accounts it showed on the way.
 */
const NO_ACCOUNT = LEAVES_NO_ACCOUNT;

/** Checks an opened backup and holds it for its restore, which then owns the file. */
async function check(plain: string, fileName: string, owner: RestoreOwner): Promise<CheckedRestore> {
    try {
        if (await isDatabaseCopy(plain)) {
            const { preview, keys } = await inspectDatabaseCopy(plain);
            if (preview.counts.users === 0) throw new ValidationError(NO_ACCOUNT);
            return { token: await holdRestore({ file: plain, fileName, preview, keys, owner }), fileName, preview };
        }
        const preview = previewOfJson(await readJson(plain));
        if (owner === "setup" && preview.counts.users === 0) throw new ValidationError(NO_ACCOUNT);
        return { token: await holdRestore({ file: plain, fileName, preview, keys: null, owner }), fileName, preview };
    } catch (error: unknown) {
        await fs.unlink(plain).catch(() => undefined);
        throw error;
    }
}

/**
 * Opens and checks an uploaded configuration backup, which then waits for Restore. A configuration
 * backup is encrypted with a key of the home tenant, which is where its key is looked up, also on
 * the sign-up page, which has no session and so no tenant of its own.
 */
export async function checkUploadedBackup(upload: ConfigUpload, owner: RestoreOwner): Promise<CheckedRestore> {
    return runAsTenant(HOME_TENANT_ID, () => checkUpload(upload, owner));
}

async function checkUpload(upload: ConfigUpload, owner: RestoreOwner): Promise<CheckedRestore> {
    const backupPath = await toTempFile(upload.backup);
    try {
        let meta: Record<string, unknown> | null = null;
        if (upload.meta) {
            try {
                meta = JSON.parse(await upload.meta.text()) as Record<string, unknown>;
            } catch {
                throw new ValidationError("The .meta.json cannot be read.");
            }
        }
        const plain = await openBackupFile(backupPath, meta, keyOverride(upload.keyHex, upload.profileId));
        return await check(plain, path.basename(upload.backup.name), owner);
    } finally {
        await fs.unlink(backupPath).catch(() => undefined);
    }
}

/**
 * The same for a configuration backup at a destination. It is read on the server, so no size limit
 * applies. The configuration backup only goes to destinations of the home tenant, so the
 * destination, its login and the key are read there, whichever tenant the admin looks at. A file at
 * a customer's destination is never taken, since whoever owns the destination could have put it there.
 */
export async function checkStoredBackup(destinationId: string, file: string, override: KeyOverride | undefined, owner: RestoreOwner): Promise<CheckedRestore> {
    return runAsTenant(HOME_TENANT_ID, () => checkStored(destinationId, file, override, owner));
}

async function checkStored(destinationId: string, file: string, override: KeyOverride | undefined, owner: RestoreOwner): Promise<CheckedRestore> {
    // The view of a destination of the home tenant passes the path on as it is, so a `..` would read
    // beside the folder of the destination, see `assertBackupPath`. The route checks it too.
    assertBackupPath(file);
    registerAdapters();
    const config = await prisma.adapterConfig.findUnique({ where: { id: destinationId } });
    if (!config) throw new ValidationError("The destination no longer exists, or it belongs to a customer. A configuration backup is only restored from a destination of the home tenant.");
    // Only a destination holds configuration backups. A directory source or a database connection is no place to read one from.
    if (config.type !== "storage" || config.storageRole !== STORAGE_ROLES.DESTINATION) {
        throw new ValidationError(`${config.name} is no destination. A configuration backup is only restored from a destination of the home tenant.`);
    }
    if (!registry.get(config.adapterId)) throw new ValidationError(`The adapter ${config.adapterId} of the destination is not available.`);
    // Shared with customers, the destination holds their folder too, which their jobs filled. No file of it is taken.
    const { adapter, config: resolved } = await openRow(config, (await isShared(config.id)) ? { kind: "provider" } : { kind: "own" });

    const local = await privateTempPath(`config_restore_${randomUUID()}_${path.basename(file)}`);
    try {
        await adapter.download(resolved, file, local);
        await restrictFile(local);
        let meta: Record<string, unknown> | null = null;
        try {
            const text = adapter.read ? await adapter.read(resolved, `${file}.meta.json`) : null;
            meta = text ? (JSON.parse(text) as Record<string, unknown>) : null;
        } catch {
            meta = null;
        }
        // A plain file there could come from anyone who may restore files into the destination, and
        // an encrypted one from anyone who may add a key to the Vault, so it opens only with the key
        // of the configuration backup or one the admin gave.
        if (!isStoredEncrypted(path.basename(file), meta)) throw new ValidationError(UNENCRYPTED_AT_DESTINATION);
        const plain = await openBackupFile(local, meta, override, "destination");
        return await check(plain, path.basename(file), owner);
    } finally {
        await fs.unlink(local).catch(() => undefined);
    }
}

/**
 * Restores a checked backup. A copy of the database replaces everything and restarts DBackup, so
 * it waits while a backup or restore runs. A file of an older version is imported as a whole and
 * says what it could not bring back.
 */
export async function applyCheckedRestore(token: string, owner: RestoreOwner): Promise<AppliedRestore> {
    const held = await peekRestore(token, owner);
    if (!held) throw new ValidationError("The checked backup is gone, it waits 30 minutes. Pick it again.");
    const database = held.preview.kind === "database";
    if (database && !beginDatabaseMaintenance()) {
        throw new ValidationError("Database maintenance or a run is starting. Restore once it has ended.");
    }
    let staged = false;
    let entry: Awaited<ReturnType<typeof takeRestore>> | undefined;
    try {
        if (database) {
            // Hold admission before the all-tenant count, including configuration backups
            // (which do not have a Running execution row). Keep the hold until restart.
            const { systemTaskService } = await import("@/services/system/system-task-service");
            if (systemTaskService.isRunning(SYSTEM_TASKS.CONFIG_BACKUP) ||
                (await runAsSystem(() => prisma.execution.count({ where: { status: "Running" } }))) > 0) {
                throw new ValidationError("A backup or restore runs right now, and the restart would stop it. Restore once it has ended.");
            }
        }
        entry = await takeRestore(token, owner);
        if (!entry) throw new ValidationError("The checked backup is gone, it waits 30 minutes. Pick it again.");
        if (entry.preview.kind === "database") {
            const actor = owner === "setup" ? null : await prisma.user.findUnique({ where: { id: owner.userId }, select: { name: true } });
            await stageDatabaseRestore(entry.file, entry.keys, { actorName: actor?.name ?? null, fileName: entry.fileName });
            staged = true;
            return { kind: "database", fileName: entry.fileName };
        }
        const { notes } = await importConfiguration(await readJson(entry.file), "OVERWRITE", undefined, { requireAccount: owner === "setup" });
        return { kind: "json", notes, fileName: entry.fileName };
    } finally {
        if (entry) await fs.unlink(entry.file).catch(() => undefined);
        if (database && !staged) {
            endDatabaseMaintenance();
            import("@/lib/execution/queue-manager").then(({ processQueue }) => processQueue())
                .catch((error: unknown) => log.warn("Failed to resume queue after refused restore", { error: String(error) }));
        }
    }
}

/** A DBackup without any account yet, the only one a restore needs no sign-in on. */
export async function hasNoAccountYet(): Promise<boolean> {
    return (await prisma.user.count()) === 0;
}
