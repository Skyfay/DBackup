import prisma from "@/lib/prisma";
import { runAsSystem } from "@/lib/tenant/context";
import { registerAdapters } from "@/lib/adapters";
import { isValidCron } from "@/lib/core/cron";
import { healthCheckService } from "./healthcheck-service";
import { logger } from "@/lib/logging/logger";
import { ValidationError, getErrorMessage, wrapError } from "@/lib/logging/errors";
import { formatBytes } from "@/lib/utils";
import { runDataRetention } from "./data-retention-service";
import { isDatabaseMaintenanceActive } from "@/lib/server/database-maintenance";
import { NOTIFICATION_EVENTS } from "@/lib/notifications/types";
import { notify } from "@/services/notifications/system-notification-service";
import { DEFAULT_TASK_CONFIG, SYSTEM_TASKS } from "./system-task-definitions";
import { checkForUpdates, startIntegrityCheck, syncPermissions, updateDbVersions, warmupStorageCache, type TaskOutcome } from "./system-task-runs";

export { SYSTEM_TASKS, DEFAULT_TASK_CONFIG } from "./system-task-definitions";

const log = logger.child({ service: "SystemTaskService" });

// Ensure adapters are registered for worker context
registerAdapters();

/** How the last run of a task went, as the Settings page shows it. */
export interface TaskRunRecord {
    /** When it started. */
    at: string;
    /** How long it took, null when only the start is known from an older version. */
    durationMs: number | null;
    ok: boolean;
    summary: string | null;
    /** The run in History, for a task that writes one. */
    executionId?: string;
    /** The run stopped with an error, rather than with a result that needs a look. */
    failed?: boolean;
}

/** Settings of another part that switch a task on and off, so both always agree. */
const CONFIG_BACKUP_ENABLED = "config.backup.enabled";
const CONFIG_BACKUP_SCHEDULE = "config.backup.schedule";
const CHECK_FOR_UPDATES = "general.checkForUpdates";

/** The tasks running right now. On globalThis, since `pnpm dev` loads this module anew after a change. */
const globalForTasks = globalThis as unknown as { runningSystemTasks?: Set<string> };
const running = (globalForTasks.runningSystemTasks ??= new Set<string>());

const defaults = (taskId: string) => DEFAULT_TASK_CONFIG[taskId as keyof typeof DEFAULT_TASK_CONFIG];
const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

async function readSetting(key: string): Promise<string | null> {
    return (await prisma.systemSetting.findUnique({ where: { key } }))?.value ?? null;
}

async function writeSetting(key: string, value: string, description?: string) {
    await prisma.systemSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value, ...(description ? { description } : {}) },
    });
}

/** The stuck run watchdog lives in its own module, which pulls the queue in with it. */
const stuckTimeout = () => import("@/services/system/stuck-execution-service");

export class SystemTaskService {

    async getTaskEnabled(taskId: string): Promise<boolean> {
        // A task that follows a setting of another part is on exactly when that setting is.
        if (taskId === SYSTEM_TASKS.CONFIG_BACKUP) {
            const value = await readSetting(CONFIG_BACKUP_ENABLED);
            return value === null ? DEFAULT_TASK_CONFIG[taskId].enabled : value === "true";
        }
        if (taskId === SYSTEM_TASKS.CHECK_FOR_UPDATES) {
            return (await readSetting(CHECK_FOR_UPDATES)) !== "false";
        }
        if (taskId === SYSTEM_TASKS.STUCK_EXECUTION_CHECK) {
            // On while it ends either kind of run: one that stopped reporting, or one that runs too long.
            const { STUCK_TIMEOUT_SETTING, MAX_RUN_SETTING } = await stuckTimeout();
            return (await readSetting(STUCK_TIMEOUT_SETTING)) !== "0" || (await readSetting(MAX_RUN_SETTING)) !== "0";
        }

        const value = await readSetting(`task.${taskId}.enabled`);
        if (value !== null) return value === "true";

        // Return default if not set in DB
        return defaults(taskId)?.enabled ?? true;
    }

    async setTaskEnabled(taskId: string, enabled: boolean) {
        if (taskId === SYSTEM_TASKS.CONFIG_BACKUP) {
            await writeSetting(CONFIG_BACKUP_ENABLED, String(enabled), "Enable Automated Configuration Backup");
            return;
        }
        if (taskId === SYSTEM_TASKS.CHECK_FOR_UPDATES) {
            await writeSetting(CHECK_FOR_UPDATES, String(enabled));
            return;
        }
        if (taskId === SYSTEM_TASKS.STUCK_EXECUTION_CHECK) {
            // Off is the timeout Never and the longest run No limit. On again brings back the defaults, unless a time is set.
            const { STUCK_TIMEOUT_SETTING, DEFAULT_STUCK_TIMEOUT_MINUTES, MAX_RUN_SETTING, DEFAULT_MAX_RUN_MINUTES } = await stuckTimeout();
            const current = await readSetting(STUCK_TIMEOUT_SETTING);
            const longest = await readSetting(MAX_RUN_SETTING);
            if (!enabled) {
                await writeSetting(STUCK_TIMEOUT_SETTING, "0");
                await writeSetting(MAX_RUN_SETTING, "0");
            } else if (current === "0" && longest === "0") {
                await writeSetting(STUCK_TIMEOUT_SETTING, String(DEFAULT_STUCK_TIMEOUT_MINUTES));
                await writeSetting(MAX_RUN_SETTING, String(DEFAULT_MAX_RUN_MINUTES));
            }
            return;
        }

        await writeSetting(`task.${taskId}.enabled`, String(enabled), `Enabled status for ${taskId}`);
    }

    async getTaskConfig(taskId: string) {
        // The schedule of the configuration backup is set in its own part. An older version
        // wrote it to the key of the task, which still counts when nothing newer is stored.
        if (taskId === SYSTEM_TASKS.CONFIG_BACKUP) {
            const own = await readSetting(CONFIG_BACKUP_SCHEDULE);
            if (own) return own;
        }

        const value = await readSetting(`task.${taskId}.schedule`);
        return value || defaults(taskId)?.interval;
    }

    async setTaskConfig(taskId: string, schedule: string) {
        const trimmed = schedule.trim();
        if (!isValidCron(trimmed)) {
            throw new ValidationError(`The scheduler cannot read the schedule "${schedule}"`, { field: "schedule" });
        }
        if (taskId === SYSTEM_TASKS.CONFIG_BACKUP) {
            await writeSetting(CONFIG_BACKUP_SCHEDULE, trimmed, "Schedule of the configuration backup");
            return;
        }
        await writeSetting(`task.${taskId}.schedule`, trimmed, `Schedule for ${taskId}`);
    }

    async getTaskRunOnStartup(taskId: string): Promise<boolean> {
        const value = await readSetting(`task.${taskId}.runOnStartup`);
        if (value !== null) return value === "true";

        // Return default if not set in DB
        return defaults(taskId)?.runOnStartup ?? false;
    }

    async setTaskRunOnStartup(taskId: string, enabled: boolean) {
        await writeSetting(`task.${taskId}.runOnStartup`, String(enabled), `Run on startup for ${taskId}`);
    }

    async getTaskLastRunAt(taskId: string): Promise<string | null> {
        return readSetting(`task.${taskId}.lastRunAt`);
    }

    /** How the last run went. A run of an older version left only its start. */
    async getTaskLastRun(taskId: string): Promise<TaskRunRecord | null> {
        const [record, startedAt] = await Promise.all([readSetting(`task.${taskId}.lastRun`), this.getTaskLastRunAt(taskId)]);
        if (record) {
            try {
                const parsed = JSON.parse(record) as TaskRunRecord;
                // A run started since the record was written has not ended yet, its start is newer.
                if (!startedAt || parsed.at >= startedAt) return parsed;
            } catch {
                // A broken record falls back to the start alone.
            }
        }
        return startedAt ? { at: startedAt, durationMs: null, ok: true, summary: null } : null;
    }

    /** The record the last run left, whether or not a run started since. */
    private async readRecord(taskId: string): Promise<TaskRunRecord | null> {
        try {
            const record = await readSetting(`task.${taskId}.lastRun`);
            return record ? (JSON.parse(record) as TaskRunRecord) : null;
        } catch {
            return null;
        }
    }

    /** A system error for a task that stopped with an error. Its delivery never holds the task up. */
    private reportError(taskId: string, error: string) {
        notify({
            eventType: NOTIFICATION_EVENTS.SYSTEM_ERROR,
            data: { component: defaults(taskId)?.label ?? taskId, error, timestamp: new Date().toISOString() },
        }).catch((notifyError: unknown) => log.warn("Could not report a failed system task", { taskId }, wrapError(notifyError)));
    }

    isRunning(taskId: string): boolean {
        return running.has(taskId);
    }

    private async setTaskLastRunAt(taskId: string, at: Date) {
        await writeSetting(`task.${taskId}.lastRunAt`, at.toISOString(), `Last run timestamp for ${taskId}`);
    }

    private async recordRun(taskId: string, startedAt: Date, outcome: TaskOutcome, failed = false) {
        running.delete(taskId);
        const record: TaskRunRecord = {
            at: startedAt.toISOString(),
            durationMs: Date.now() - startedAt.getTime(),
            ok: outcome.ok ?? true,
            summary: outcome.summary ?? null,
            ...(outcome.executionId ? { executionId: outcome.executionId } : {}),
            ...(failed ? { failed: true } : {}),
        };
        try {
            await writeSetting(`task.${taskId}.lastRun`, JSON.stringify(record), `Last run of ${taskId}`);
        } catch (error: unknown) {
            log.warn("Could not record the run of a system task", { taskId }, wrapError(error));
        }
    }

    /** Runs a system task for every tenant, also when someone starts it from a page of one. */
    runTask(taskId: string, triggerType?: "Manual" | "Scheduler" | "Api", triggerLabel?: string): Promise<string | undefined> {
        return runAsSystem(() => this.runForAllTenants(taskId, triggerType, triggerLabel));
    }

    private async runForAllTenants(taskId: string, triggerType?: "Manual" | "Scheduler" | "Api", triggerLabel?: string): Promise<string | undefined> {
        // VACUUM or a database download holds Prisma's only connection. A task started now
        // would just queue behind it until the pool timeout fails it.
        if (isDatabaseMaintenanceActive()) {
            log.info("Skipping system task during database maintenance", { taskId });
            return undefined;
        }

        // A start while the task still runs is skipped, like the health check of every minute that
        // takes longer than a minute on a busy instance. Taken before the first await, so two starts
        // at once cannot both pass.
        if (running.has(taskId)) {
            log.info("Skipping system task, it is still running", { taskId });
            return undefined;
        }
        running.add(taskId);

        log.info("Running system task", { taskId });
        const startedAt = new Date();
        try {
            await this.setTaskLastRunAt(taskId, startedAt);
        } catch (error: unknown) {
            running.delete(taskId);
            throw error;
        }

        let outcome: TaskOutcome;
        try {
            outcome = await this.execute(taskId, triggerType, triggerLabel, startedAt);
        } catch (error: unknown) {
            const message = getErrorMessage(error);
            const before = await this.readRecord(taskId);
            await this.recordRun(taskId, startedAt, { ok: false, summary: message }, true);
            // Reported once, not again while the task keeps failing, until it runs through again.
            if (!before?.failed) this.reportError(taskId, message);
            throw error;
        }
        // A task that goes on in the background records itself when it ends.
        if (!outcome.pending) await this.recordRun(taskId, startedAt, outcome);
        return outcome.executionId;
    }

    private async execute(taskId: string, triggerType: "Manual" | "Scheduler" | "Api" | undefined, triggerLabel: string | undefined, startedAt: Date): Promise<TaskOutcome> {
        switch (taskId) {
            case SYSTEM_TASKS.UPDATE_DB_VERSIONS:
                return updateDbVersions();
            case SYSTEM_TASKS.HEALTH_CHECK:
                // Run now checks every connection at once, the schedule only those that are due.
                await healthCheckService.performHealthCheck({ all: triggerType !== undefined && triggerType !== "Scheduler" });
                return {};
            case SYSTEM_TASKS.STUCK_EXECUTION_CHECK: {
                const { sweepStuckExecutions } = await stuckTimeout();
                const sweep = await sweepStuckExecutions();
                if (sweep.cancelled > 0) return { ok: false, summary: `${plural(sweep.cancelled, "stuck run", "stuck runs")} failed` };
                return { summary: sweep.checked > 0 ? "Nothing stuck" : "Nothing running" };
            }
            case SYSTEM_TASKS.CLEAN_OLD_LOGS: {
                const result = await runDataRetention();
                const counts = Object.values(result);
                const removed = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
                return { summary: removed > 0 ? `${removed.toLocaleString("en-US")} removed` : "Nothing to remove" };
            }
            case SYSTEM_TASKS.SYNC_PERMISSIONS:
                return syncPermissions();
            case SYSTEM_TASKS.CHECK_FOR_UPDATES:
                return checkForUpdates();
            case SYSTEM_TASKS.CONFIG_BACKUP: {
                // Dynamic import to avoid circular dep if config-runner imports something that imports this.
                const { runConfigBackup } = await import("@/lib/runner/config-runner");
                // A run without a trigger comes from the schedule, like a job the scheduler starts.
                const result = await runConfigBackup({ type: triggerType ?? "Scheduler", label: triggerLabel ?? "Scheduler" });
                if (!result) return {};
                return "skipped" in result ? { summary: result.skipped } : { summary: `To ${result.destination}` };
            }
            case SYSTEM_TASKS.INTEGRITY_CHECK:
                return startIntegrityCheck(triggerType, triggerLabel, (outcome) => this.recordRun(taskId, startedAt, outcome));
            case SYSTEM_TASKS.REFRESH_STORAGE_STATS: {
                const { refreshStorageStatsCache } = await import("@/services/dashboard-service");
                const volumes = await refreshStorageStatsCache();
                return Array.isArray(volumes) ? { summary: plural(volumes.length, "destination", "destinations") } : {};
            }
            case SYSTEM_TASKS.WARMUP_STORAGE_CACHE:
                return warmupStorageCache();
            case SYSTEM_TASKS.OPTIMIZE_DATABASE: {
                const { optimizeDatabase } = await import("@/services/system/database-optimize");
                const result = await optimizeDatabase();
                if (result.status === "skipped") return { summary: result.reclaimableBytes > 0 ? `Only ${formatBytes(result.reclaimableBytes, 1)} unused` : "Nothing unused" };
                if (result.status === "waited") {
                    return { ok: false, summary: result.running > 0 ? `${plural(result.running, "run", "runs")} kept going for an hour` : "The database stayed busy for an hour" };
                }
                return { summary: `${formatBytes(Math.max(0, result.beforeBytes - result.afterBytes), 1)} freed` };
            }
            default:
                log.warn("Unknown system task", { taskId });
                return {};
        }
    }
}

export const systemTaskService = new SystemTaskService();
