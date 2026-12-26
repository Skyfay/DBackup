import prisma from "@/lib/prisma";
import { registry } from "@/lib/core/registry";
import { runConnectivityCheck } from "@/lib/transport/adapter-invoke";
import { resolveAdapterConfig } from "@/lib/adapters/config-resolver";
import { logger } from "@/lib/logging/logger";
import { wrapError, getErrorMessage } from "@/lib/logging/errors";
import { notify, getNotificationConfig } from "@/services/notifications/system-notification-service";
import { NOTIFICATION_EVENTS } from "@/lib/notifications/types";
import { isAirGapped } from "@/lib/core/air-gap";
import { isStorageRole } from "@/lib/core/storage-roles";
import { createConcurrencyGate } from "@/lib/concurrency";
import { connectionHealthInterval, delayUntilSecond, healthCheckSecond, isHealthCheckDue } from "@/lib/core/health-pacing";
import { getHealthPacing } from "@/services/system/system-settings-service";

const log = logger.child({ service: "HealthCheckService" });

// Timeout for individual adapter health checks (15 seconds)
const ADAPTER_CHECK_TIMEOUT_MS = 15_000;
// Maximum number of concurrent health checks
const MAX_CONCURRENT_CHECKS = 5;
// Default cooldown between repeated offline notifications (24 hours)
const DEFAULT_REMINDER_COOLDOWN_MS = 24 * 60 * 60 * 1000;
// SystemSetting key for offline notification state
const OFFLINE_STATE_KEY = "healthcheck.offline.state";

/** Per-adapter offline notification state */
interface OfflineNotificationState {
  /** Whether an offline notification has been sent and the adapter is still offline */
  active: boolean;
  /** ISO timestamp of the last notification sent */
  lastNotifiedAt: string | null;
}

/** Map of adapter config ID → notification state */
type OfflineStateMap = Record<string, OfflineNotificationState>;

async function loadOfflineStates(): Promise<OfflineStateMap> {
    const row = await prisma.systemSetting.findUnique({ where: { key: OFFLINE_STATE_KEY } });
    if (!row) return {};
    try {
        return JSON.parse(row.value) as OfflineStateMap;
    } catch {
        return {};
    }
}

async function saveOfflineStates(states: OfflineStateMap): Promise<void> {
    await prisma.systemSetting.upsert({
        where: { key: OFFLINE_STATE_KEY },
        update: { value: JSON.stringify(states) },
        create: {
            key: OFFLINE_STATE_KEY,
            value: JSON.stringify(states),
            description: "Health check offline notification state tracking",
        },
    });
}

function shouldNotifyOffline(state: OfflineNotificationState | undefined, cooldownMs: number): boolean {
    if (!state || !state.active) return true;
    if (!state.lastNotifiedAt) return true;
    if (cooldownMs === 0) return false;
    return Date.now() - new Date(state.lastNotifiedAt).getTime() >= cooldownMs;
}

/** The metadata of a connection as an object, empty when it is missing or broken. */
function metadataOf(value: string | null): Record<string, unknown> {
    if (!value) return {};
    try {
        const parsed: unknown = JSON.parse(value);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

export interface HealthCheckOptions {
    /** Check every connection right away, like Run now, instead of only those that are due at their second. */
    all?: boolean;
}

export class HealthCheckService {
    /**
     * One tick of the system task. A connection is checked when it is due, see `isHealthCheckDue`,
     * at its own second of the minute, see `healthCheckSecond`, so the logins of SSH checks keep
     * away from the cron jobs of second 0 and a healthy server sees one every few minutes only.
     */
    async performHealthCheck(options: HealthCheckOptions = {}) {
        log.debug("Starting health check cycle");
        const configs = await prisma.adapterConfig.findMany({
            where: {
                OR: [
                    { type: 'database' },
                    { type: 'storage' }
                ]
            }
        });

        const pacing = await getHealthPacing();
        const now = new Date();
        const planned = configs.flatMap((config) => {
            const delayMs = options.all ? 0 : delayUntilSecond(healthCheckSecond(config.id, pacing.window), now);
            const interval = connectionHealthInterval(metadataOf(config.metadata), pacing.healthyMinutes);
            const due = options.all || isHealthCheckDue(config, interval, new Date(now.getTime() + delayMs));
            return due ? [{ config, delayMs }] : [];
        });
        if (planned.length === 0) {
            log.debug("No connection is due for a health check");
            return;
        }

        // Load offline notification state and reminder cooldown
        const offlineStates = await loadOfflineStates();
        let reminderCooldownMs = DEFAULT_REMINDER_COOLDOWN_MS;
        try {
            const notifConfig = await getNotificationConfig();
            const eventCfg = notifConfig.events[NOTIFICATION_EVENTS.CONNECTION_OFFLINE];
            if (eventCfg?.reminderIntervalHours !== undefined && eventCfg.reminderIntervalHours !== null) {
                reminderCooldownMs = eventCfg.reminderIntervalHours * 60 * 60 * 1000;
            }
        } catch {
            // Fall back to default cooldown
        }

        // Each check waits for its second, then for a free slot. The task waits for all of them,
        // so the next tick of a busy instance is skipped rather than checking a connection twice.
        const gate = createConcurrencyGate(MAX_CONCURRENT_CHECKS);
        const results = await Promise.allSettled(planned.map(async ({ config, delayMs }) => {
            if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
            return gate(() => this.checkAdapter(config, offlineStates, reminderCooldownMs));
        }));
        const stateChanged = results.some((result) => result.status === "fulfilled" && result.value);

        // Persist offline states if anything changed
        if (stateChanged) {
            try {
                await saveOfflineStates(offlineStates);
            } catch (e) {
                log.error("Failed to save offline notification states", {}, wrapError(e));
            }
        }

        log.debug("Health check cycle completed", { checked: planned.length, connections: configs.length });
    }

    /** Delete health check logs older than the given retention period (in days). */
    async cleanOldLogs(retentionDays: number) {
        const retentionDate = new Date();
        retentionDate.setDate(retentionDate.getDate() - retentionDays);

        const deleted = await prisma.healthCheckLog.deleteMany({
            where: {
                createdAt: {
                    lt: retentionDate
                }
            }
        });
        return deleted.count;
    }

    /**
     * Check a single adapter and return whether offline state changed.
     */
    private async checkAdapter(
        configRow: any,
        offlineStates: OfflineStateMap,
        reminderCooldownMs: number,
    ): Promise<boolean> {
        let latency = 0;
        let errorMsg: string | null = null;
        let success = false;

        try {
            const adapter = registry.get(configRow.adapterId);
            if (!adapter) {
                throw new Error(`Adapter ${configRow.adapterId} not found`);
            }

            const checkFn = adapter.ping ?? adapter.test;
            if (!checkFn) {
                // If ping/test not supported, we skip
                return false;
            }

             // Resolve adapter config (merges credential profile if present)
            let config;
            try {
                config = await resolveAdapterConfig(configRow);
            } catch(e: unknown) {
                throw new Error(`Config decrypt failed: ${getErrorMessage(e)}`);
            }

            const start = Date.now();
            const result = (await runConnectivityCheck(adapter, config, {
                timeoutMs: ADAPTER_CHECK_TIMEOUT_MS,
                label: configRow.name || configRow.id,
                // A directory source is only read, so it is checked for read access alone.
                context: configRow.type === "storage" && isStorageRole(configRow.storageRole) ? { role: configRow.storageRole } : undefined,
            }))!;
            const end = Date.now();
            latency = end - start;

            success = result.success;
            if (!success) {
                errorMsg = result.message;
            }

        } catch (e: unknown) {
            success = false;
            errorMsg = getErrorMessage(e);
        }

        // Status Logic
        let newStatus = 'ONLINE';
        const consecutiveFailures = success ? 0 : (configRow.consecutiveFailures + 1);

        if (!success) {
            if (consecutiveFailures >= 3) {
                newStatus = 'OFFLINE';
            } else {
                newStatus = 'DEGRADED';
            }
        }

        try {
            // Update DB
            await prisma.$transaction([
                prisma.healthCheckLog.create({
                    data: {
                        adapterConfigId: configRow.id,
                        status: newStatus as any,
                        latencyMs: latency,
                        error: errorMsg
                    }
                }),
                prisma.adapterConfig.update({
                    where: { id: configRow.id },
                    data: {
                        lastHealthCheck: new Date(),
                        lastStatus: newStatus as any,
                        consecutiveFailures: consecutiveFailures
                    }
                })
            ]);
        } catch (e) {
            log.error("Failed to update health check status", { configName: configRow.name }, wrapError(e));
        }

        // ── Offline Notification Logic ─────────────────────────
        let stateChanged = false;
        const currentState = offlineStates[configRow.id];

        // An air-gapped destination is away on purpose, so it reports neither going nor coming back.
        // A state left from before it was marked goes too, or it would report coming back later.
        if (isAirGapped(configRow)) {
            if (currentState) {
                delete offlineStates[configRow.id];
                stateChanged = true;
            }
            return stateChanged;
        }

        // Skip notifications if explicitly disabled for this adapter
        const meta = configRow.metadata ? JSON.parse(configRow.metadata) : {};
        if (meta.healthNotificationsDisabled === true) {
            return stateChanged;
        }

        if (newStatus === "OFFLINE") {
            // Adapter just became or remains offline - check if we should notify
            if (shouldNotifyOffline(currentState, reminderCooldownMs)) {
                try {
                    await notify({
                        eventType: NOTIFICATION_EVENTS.CONNECTION_OFFLINE,
                        data: {
                            adapterName: configRow.name || configRow.id,
                            adapterType: configRow.type as "database" | "storage",
                            adapterId: configRow.adapterId,
                            configId: configRow.id,
                            consecutiveFailures,
                            lastError: errorMsg || undefined,
                            timestamp: new Date().toISOString(),
                        },
                    });
                } catch (e) {
                    log.error("Failed to send offline notification", { configName: configRow.name }, wrapError(e));
                }
                offlineStates[configRow.id] = { active: true, lastNotifiedAt: new Date().toISOString() };
                stateChanged = true;
            } else if (!currentState?.active) {
                offlineStates[configRow.id] = { active: true, lastNotifiedAt: currentState?.lastNotifiedAt ?? null };
                stateChanged = true;
            }
        } else if (currentState?.active) {
            // Adapter recovered - send recovery notification and reset state
            let downtime: string | undefined;
            if (currentState.lastNotifiedAt) {
                const ms = Date.now() - new Date(currentState.lastNotifiedAt).getTime();
                const hours = Math.floor(ms / (60 * 60 * 1000));
                const minutes = Math.floor((ms % (60 * 60 * 1000)) / (60 * 1000));
                downtime = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
            }
            try {
                await notify({
                    eventType: NOTIFICATION_EVENTS.CONNECTION_ONLINE,
                    data: {
                        adapterName: configRow.name || configRow.id,
                        adapterType: configRow.type as "database" | "storage",
                        adapterId: configRow.adapterId,
                        configId: configRow.id,
                        downtime,
                        timestamp: new Date().toISOString(),
                    },
                });
            } catch (e) {
                log.error("Failed to send recovery notification", { configName: configRow.name }, wrapError(e));
            }
            delete offlineStates[configRow.id];
            stateChanged = true;
        }

        return stateChanged;
    }
}

export const healthCheckService = new HealthCheckService();
