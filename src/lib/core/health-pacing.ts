/**
 * When a connection gets its health check. The system task Health checks runs every minute, but a
 * connection that passed its last check waits for its interval, and each check starts at a second
 * of the minute of its own, which comes from the id of its connection and stays the same.
 *
 * Every check over SSH is a login on the server, which opens a session there and on systemd starts
 * the user manager of that account. A check at second 0 meets the cron jobs of that minute and can
 * take them down with it when the user manager stops, so the checks keep away from the full minute.
 * Plain functions, so the Settings page, the connection form and the service share them.
 */

/** The interval of a connection that passed its last check, unless the connection sets its own. */
export const DEFAULT_HEALTHY_INTERVAL_MINUTES = 5;
export const MIN_HEALTH_INTERVAL_MINUTES = 1;
export const MAX_HEALTH_INTERVAL_MINUTES = 1440;

/** The choices of the Settings page and of the connection form. */
export const HEALTH_INTERVAL_CHOICES = [1, 2, 5, 10, 15, 30, 60, 180, 360, 720, 1440] as const;

/** The seconds of the minute the checks spread over. Far enough from the cron jobs of second 0. */
export const DEFAULT_HEALTH_WINDOW = { start: 5, end: 30 } as const;

/** Where the settings of the pacing are stored. */
export const HEALTH_PACING_KEYS = {
    healthyMinutes: "healthcheck.healthyIntervalMinutes",
    spread: "healthcheck.spread",
    windowStart: "healthcheck.windowStart",
    windowEnd: "healthcheck.windowEnd",
} as const;

/** The metadata key of the interval of one connection, missing when it follows the setting. */
export const HEALTH_INTERVAL_KEY = "healthCheckIntervalMinutes";

/**
 * How early a check may come before its interval is up. The minute ticks and the second of a
 * connection shift a little from one check to the next, and a check that waits a whole minute
 * more for a few seconds would stretch every interval by one.
 */
const EARLY_MS = 30_000;

export interface HealthWindow {
    /** Spread the checks over the seconds below, or start them all at the tick like before. */
    spread: boolean;
    start: number;
    end: number;
}

/** A whole number of minutes in the allowed range, or null. */
export function healthIntervalOf(value: unknown): number | null {
    const minutes = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    if (typeof minutes !== "number" || !Number.isInteger(minutes)) return null;
    if (minutes < MIN_HEALTH_INTERVAL_MINUTES || minutes > MAX_HEALTH_INTERVAL_MINUTES) return null;
    return minutes;
}

/** Why the health check interval a connection would store is refused, null when it is fine or missing. */
export function healthIntervalRefusal(metadata: unknown): string | null {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
    const value = (metadata as Record<string, unknown>)[HEALTH_INTERVAL_KEY];
    if (value === undefined || value === null) return null;
    return healthIntervalOf(value) === null
        ? `The health check interval is a whole number of minutes from ${MIN_HEALTH_INTERVAL_MINUTES} to ${MAX_HEALTH_INTERVAL_MINUTES}.`
        : null;
}

/** The interval of a connection: its own from its metadata, or the one of the setting. */
export function connectionHealthInterval(metadata: Record<string, unknown>, globalMinutes: number): number {
    return healthIntervalOf(metadata[HEALTH_INTERVAL_KEY]) ?? globalMinutes;
}

/**
 * Whether a connection gets checked at this tick. One that failed its last check, or never had
 * one, is checked every minute until it passes again, so an outage still shows within minutes.
 */
export function isHealthCheckDue(
    connection: { lastStatus: string | null; lastHealthCheck: Date | null },
    intervalMinutes: number,
    at: Date,
): boolean {
    if (!connection.lastHealthCheck) return true;
    if ((connection.lastStatus ?? "ONLINE") !== "ONLINE") return true;
    return at.getTime() - connection.lastHealthCheck.getTime() >= intervalMinutes * 60_000 - EARLY_MS;
}

/** A window with its seconds in order and inside the minute. */
export function normalizeHealthWindow(window: HealthWindow): HealthWindow {
    const clamp = (second: number) => Math.min(59, Math.max(0, Math.trunc(Number.isFinite(second) ? second : 0)));
    const start = clamp(window.start);
    const end = clamp(window.end);
    return { spread: window.spread, start: Math.min(start, end), end: Math.max(start, end) };
}

/** FNV-1a, a hash that stays the same for an id on every instance and after every restart. */
function hashOf(text: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
}

/** The second of the minute the check of a connection starts at, 0 when the checks do not spread. */
export function healthCheckSecond(connectionId: string, window: HealthWindow): number {
    const { spread, start, end } = normalizeHealthWindow(window);
    if (!spread) return 0;
    return start + (hashOf(connectionId) % (end - start + 1));
}

/** How long to wait from now until that second of the current minute, 0 when it has passed. */
export function delayUntilSecond(second: number, now: Date): number {
    const intoMinute = now.getTime() % 60_000;
    return Math.max(0, second * 1000 - intoMinute);
}
