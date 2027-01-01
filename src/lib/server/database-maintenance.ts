/**
 * Database Maintenance Flag
 *
 * Set while VACUUM or a database snapshot runs. Both hold Prisma's single SQLite connection for
 * as long as they take, so every other query waits behind them and fails once the pool timeout
 * is reached. Anything that would start a backup, restore or system task checks this flag first
 * and holds off instead.
 *
 * Kept on globalThis so the queue, the services and the API routes see the same value even when
 * the bundler gives them separate module instances.
 */

import { ServiceError } from "@/lib/logging/errors";

/** Error code for work that cannot start during maintenance. The API maps it to 409. */
export const DATABASE_BUSY = "DATABASE_BUSY";

const globalForMaintenance = globalThis as unknown as {
    databaseMaintenanceActive: boolean | undefined;
    databaseMaintenanceWaiting: boolean | undefined;
    executionStarts: number | undefined;
};

export function isDatabaseMaintenanceActive(): boolean {
    return globalForMaintenance.databaseMaintenanceActive === true;
}

/** Claims the flag. Returns false when another maintenance operation already holds it. */
export function beginDatabaseMaintenance(): boolean {
    if (globalForMaintenance.databaseMaintenanceActive || globalForMaintenance.executionStarts) return false;
    globalForMaintenance.databaseMaintenanceActive = true;
    return true;
}

export function endDatabaseMaintenance(): void {
    globalForMaintenance.databaseMaintenanceActive = false;
}

/**
 * Set while a scheduled maintenance waits for the runs of now to end before it starts. The queue
 * starts no new run meanwhile, so the wait has an end. Everything else carries on, since only the
 * maintenance itself holds the connection.
 */
export function isRunHoldActive(): boolean {
    return globalForMaintenance.databaseMaintenanceWaiting === true;
}

/** Holds new runs back. Returns false when another maintenance holds them already. */
export function beginRunHold(): boolean {
    if (globalForMaintenance.databaseMaintenanceWaiting) return false;
    globalForMaintenance.databaseMaintenanceWaiting = true;
    return true;
}

export function endRunHold(): void {
    globalForMaintenance.databaseMaintenanceWaiting = false;
}

/** Reserve the short interval between admission and the persisted Running row.
 * Maintenance cannot begin while a claim is in flight, even when Prisma awaits tenant scope.
 * The caller releases in finally after the claim settles, not after the whole run.
 */
export function beginExecutionStart(): (() => void) | undefined {
    if (isDatabaseMaintenanceActive()) return undefined;
    globalForMaintenance.executionStarts = (globalForMaintenance.executionStarts ?? 0) + 1;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        globalForMaintenance.executionStarts = (globalForMaintenance.executionStarts ?? 1) - 1;
    };
}

export async function withExecutionStart<T>(operation: string, start: () => Promise<T>): Promise<T> {
    assertNoDatabaseMaintenance(operation);
    const release = beginExecutionStart()!;
    try { return await start(); }
    finally { release(); }
}

/** Throws for a run that would otherwise start in the middle of maintenance. */
export function assertNoDatabaseMaintenance(operation: string): void {
    if (isDatabaseMaintenanceActive()) {
        throw new ServiceError(
            "DatabaseMaintenance",
            operation,
            "Database maintenance is in progress. Try again in a moment.",
            { code: DATABASE_BUSY }
        );
    }
}
