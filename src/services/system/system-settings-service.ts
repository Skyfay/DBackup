/**
 * The plain parts of the Settings page, General, Sign-in and Privacy: each read with its defaults
 * and saved as a whole, the way its save bar hands it over.
 */

import prisma from "@/lib/prisma";
import { isEmailLoginDisabled } from "@/lib/auth/env-flags";
import { ValidationError, wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";
import { getLoginImageInfo, LOGIN_LOOK_KEY, type LoginLook } from "./login-image-service";
import { DEFAULT_SESSION_DURATION } from "@/lib/auth/session-lifetime";
import {
    DEFAULT_HEALTH_WINDOW,
    DEFAULT_HEALTHY_INTERVAL_MINUTES,
    HEALTH_PACING_KEYS,
    MAX_HEALTH_INTERVAL_MINUTES,
    MIN_HEALTH_INTERVAL_MINUTES,
    normalizeHealthWindow,
    type HealthWindow,
} from "@/lib/core/health-pacing";

const log = logger.child({ service: "SystemSettingsService" });

export interface GeneralSettings {
    /** Shown in the browser tab as "DBackup | name", empty for DBackup alone. */
    instanceName: string;
    timezone: string;
    maxConcurrentJobs: number;
    /** Minutes without progress before a run fails, 0 for never. */
    stuckTimeoutMinutes: number;
    /** The longest a run may take in minutes, progress or not, 0 for no limit. */
    maxRunMinutes: number;
    checkForUpdates: boolean;
    showQuickSetup: boolean;
    /** Minutes between the health checks of a connection that passed its last one. */
    healthyCheckMinutes: number;
    /** Each connection gets its check at a second of its own inside the window below. */
    healthCheckSpread: boolean;
    healthCheckWindowStart: number;
    healthCheckWindowEnd: number;
}

/** When the health checks run, see `lib/core/health-pacing.ts`. */
export interface HealthPacing {
    healthyMinutes: number;
    window: HealthWindow;
}

export interface SignInSettings {
    /** How long a session lasts, in seconds. */
    sessionDuration: number;
    passkeyLogin: boolean;
    /** What the left of the login page shows, the logos of the adapters or the picture of the instance. */
    loginLook: LoginLook;
}

export interface PrivacySettings {
    includeActorInMetadata: boolean;
}

export const MAX_CONCURRENT_JOBS = 10;

const KEYS = {
    instanceName: "general.instanceName",
    timezone: "system.timezone",
    maxConcurrentJobs: "maxConcurrentJobs",
    checkForUpdates: "general.checkForUpdates",
    showQuickSetup: "general.showQuickSetup",
    sessionDuration: "auth.sessionDuration",
    // Stored the other way round, true turns the passkey button off.
    disablePasskeyLogin: "auth.disablePasskeyLogin",
    loginLook: LOGIN_LOOK_KEY,
    includeActor: "privacy.includeActorInMetadata",
    healthyCheckMinutes: HEALTH_PACING_KEYS.healthyMinutes,
    healthCheckSpread: HEALTH_PACING_KEYS.spread,
    healthCheckWindowStart: HEALTH_PACING_KEYS.windowStart,
    healthCheckWindowEnd: HEALTH_PACING_KEYS.windowEnd,
} as const;

/** The stuck run watchdog lives in its own module, which pulls the queue in with it. */
const stuckTimeout = () => import("@/services/system/stuck-execution-service");

async function readAll(keys: string[]): Promise<Map<string, string>> {
    const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } });
    return new Map(rows.map((row) => [row.key, row.value]));
}

function upsert(key: string, value: string, description?: string) {
    return prisma.systemSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value, ...(description ? { description } : {}) },
    });
}

/** A whole number from storage, or the fallback when it is missing or broken. */
function whole(value: string | undefined, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
    const parsed = Number.parseInt(value ?? "", 10);
    return Number.isFinite(parsed) && parsed >= min ? Math.min(parsed, max) : fallback;
}

export async function getGeneralSettings(): Promise<GeneralSettings> {
    const { STUCK_TIMEOUT_SETTING, DEFAULT_STUCK_TIMEOUT_MINUTES, MAX_RUN_SETTING, DEFAULT_MAX_RUN_MINUTES } = await stuckTimeout();
    const stored = await readAll([...Object.values(KEYS), STUCK_TIMEOUT_SETTING, MAX_RUN_SETTING]);
    return {
        instanceName: stored.get(KEYS.instanceName) ?? "",
        timezone: stored.get(KEYS.timezone) || "UTC",
        maxConcurrentJobs: whole(stored.get(KEYS.maxConcurrentJobs), 1, 1, MAX_CONCURRENT_JOBS),
        stuckTimeoutMinutes: whole(stored.get(STUCK_TIMEOUT_SETTING), DEFAULT_STUCK_TIMEOUT_MINUTES, 0),
        maxRunMinutes: whole(stored.get(MAX_RUN_SETTING), DEFAULT_MAX_RUN_MINUTES, 0),
        checkForUpdates: stored.get(KEYS.checkForUpdates) !== "false",
        showQuickSetup: stored.get(KEYS.showQuickSetup) === "true",
        ...generalPacing(pacingOf(stored)),
    };
}

function generalPacing(pacing: HealthPacing) {
    return {
        healthyCheckMinutes: pacing.healthyMinutes,
        healthCheckSpread: pacing.window.spread,
        healthCheckWindowStart: pacing.window.start,
        healthCheckWindowEnd: pacing.window.end,
    };
}

function pacingOf(stored: Map<string, string>): HealthPacing {
    return {
        healthyMinutes: whole(stored.get(KEYS.healthyCheckMinutes), DEFAULT_HEALTHY_INTERVAL_MINUTES, MIN_HEALTH_INTERVAL_MINUTES, MAX_HEALTH_INTERVAL_MINUTES),
        window: normalizeHealthWindow({
            spread: stored.get(KEYS.healthCheckSpread) !== "false",
            start: whole(stored.get(KEYS.healthCheckWindowStart), DEFAULT_HEALTH_WINDOW.start, 0, 59),
            end: whole(stored.get(KEYS.healthCheckWindowEnd), DEFAULT_HEALTH_WINDOW.end, 0, 59),
        }),
    };
}

/** When the health checks run: the interval of a healthy connection and the seconds they spread over. */
export async function getHealthPacing(): Promise<HealthPacing> {
    return pacingOf(await readAll([KEYS.healthyCheckMinutes, KEYS.healthCheckSpread, KEYS.healthCheckWindowStart, KEYS.healthCheckWindowEnd]));
}

/** The time zone the scheduler plans in, UTC until one is set. */
export async function getTimezone(): Promise<string> {
    const stored = await readAll([KEYS.timezone]);
    return stored.get(KEYS.timezone) || "UTC";
}

/** The name of the instance, empty when none is set. */
export async function getInstanceName(): Promise<string> {
    const stored = await readAll([KEYS.instanceName]);
    return stored.get(KEYS.instanceName)?.trim() ?? "";
}

/**
 * Saves the General part. The scheduler starts over when the time zone changes, or a setting
 * that a system task follows, like Look for new versions.
 */
export async function saveGeneralSettings(next: GeneralSettings): Promise<void> {
    const { STUCK_TIMEOUT_SETTING, MAX_RUN_SETTING } = await stuckTimeout();
    const before = await getGeneralSettings();
    await prisma.$transaction([
        upsert(KEYS.instanceName, next.instanceName.trim(), "Custom instance name shown in the browser tab title"),
        upsert(KEYS.timezone, next.timezone, "System-wide timezone for scheduler"),
        upsert(KEYS.maxConcurrentJobs, String(next.maxConcurrentJobs)),
        upsert(STUCK_TIMEOUT_SETTING, String(next.stuckTimeoutMinutes)),
        upsert(MAX_RUN_SETTING, String(next.maxRunMinutes)),
        upsert(KEYS.checkForUpdates, String(next.checkForUpdates)),
        upsert(KEYS.showQuickSetup, String(next.showQuickSetup)),
        upsert(KEYS.healthyCheckMinutes, String(next.healthyCheckMinutes), "Minutes between the health checks of a healthy connection"),
        upsert(KEYS.healthCheckSpread, String(next.healthCheckSpread)),
        upsert(KEYS.healthCheckWindowStart, String(Math.min(next.healthCheckWindowStart, next.healthCheckWindowEnd))),
        upsert(KEYS.healthCheckWindowEnd, String(Math.max(next.healthCheckWindowStart, next.healthCheckWindowEnd))),
    ]);

    const watchdogOff = (settings: GeneralSettings) => settings.stuckTimeoutMinutes === 0 && settings.maxRunMinutes === 0;
    const followed = before.checkForUpdates !== next.checkForUpdates || watchdogOff(before) !== watchdogOff(next);
    if (before.timezone !== next.timezone || followed) {
        const { scheduler } = await import("@/lib/server/scheduler");
        scheduler.refresh().catch((e) => log.error("Scheduler refresh failed after the general settings changed", {}, wrapError(e)));
    }
}

export async function getSignInSettings(): Promise<SignInSettings> {
    const stored = await readAll([KEYS.sessionDuration, KEYS.disablePasskeyLogin, KEYS.loginLook]);
    return {
        sessionDuration: whole(stored.get(KEYS.sessionDuration), DEFAULT_SESSION_DURATION, 1),
        passkeyLogin: stored.get(KEYS.disablePasskeyLogin) !== "true",
        loginLook: stored.get(KEYS.loginLook) === "image" ? "image" : "logos",
    };
}

/**
 * Whether turning the passkey button off would leave nobody a way to sign in: the container
 * turned passwords off with DISABLE_EMAIL_LOGIN, and no sign-in provider of the platform is on. A
 * provider of a tenant signs in only that tenant's people, never a platform admin.
 */
export async function passkeyIsLastWayIn(): Promise<boolean> {
    if (!isEmailLoginDisabled()) return false;
    return (await prisma.ssoProvider.count({ where: { enabled: true, tenantId: null } })) === 0;
}

export async function saveSignInSettings(next: SignInSettings): Promise<void> {
    const before = await getSignInSettings();
    if (before.passkeyLogin && !next.passkeyLogin && (await passkeyIsLastWayIn())) {
        throw new ValidationError(
            "DISABLE_EMAIL_LOGIN turns passwords off and no sign-in provider is on, so a passkey is the only way left to sign in.",
            { field: "passkeyLogin" }
        );
    }
    if (next.loginLook === "image" && before.loginLook !== "image" && !(await getLoginImageInfo())) {
        throw new ValidationError("Upload a picture first, the login page has none yet.", { field: "loginLook" });
    }
    await prisma.$transaction([
        upsert(KEYS.sessionDuration, String(next.sessionDuration)),
        upsert(KEYS.disablePasskeyLogin, String(!next.passkeyLogin)),
        upsert(KEYS.loginLook, next.loginLook),
    ]);
}

export async function getPrivacySettings(): Promise<PrivacySettings> {
    const stored = await readAll([KEYS.includeActor]);
    return { includeActorInMetadata: stored.get(KEYS.includeActor) !== "false" };
}

export async function savePrivacySettings(next: PrivacySettings): Promise<void> {
    await upsert(KEYS.includeActor, String(next.includeActorInMetadata));
}
