import { describe, expect, it } from "vitest";
import {
    connectionHealthInterval,
    delayUntilSecond,
    HEALTH_INTERVAL_KEY,
    healthCheckSecond,
    healthIntervalOf,
    healthIntervalRefusal,
    isHealthCheckDue,
    normalizeHealthWindow,
} from "@/lib/core/health-pacing";

const MINUTE = 60_000;
const at = new Date("2026-11-29T12:00:20.000Z");

describe("when a connection is due for its health check", () => {
    it("checks a connection that never had a check", () => {
        expect(isHealthCheckDue({ lastStatus: "ONLINE", lastHealthCheck: null }, 5, at)).toBe(true);
    });

    it("leaves a healthy connection alone until its interval is up", () => {
        const checked = new Date(at.getTime() - 2 * MINUTE);
        expect(isHealthCheckDue({ lastStatus: "ONLINE", lastHealthCheck: checked }, 5, at)).toBe(false);
    });

    it("checks a healthy connection once its interval is up, a few seconds early included", () => {
        const checked = new Date(at.getTime() - 5 * MINUTE + 3_000);
        expect(isHealthCheckDue({ lastStatus: "ONLINE", lastHealthCheck: checked }, 5, at)).toBe(true);
    });

    it("checks a connection that failed every minute until it answers again", () => {
        const checked = new Date(at.getTime() - MINUTE);
        expect(isHealthCheckDue({ lastStatus: "DEGRADED", lastHealthCheck: checked }, 60, at)).toBe(true);
        expect(isHealthCheckDue({ lastStatus: "OFFLINE", lastHealthCheck: checked }, 60, at)).toBe(true);
    });

    it("keeps the minute of the old behavior with an interval of one", () => {
        const checked = new Date(at.getTime() - MINUTE + 2_000);
        expect(isHealthCheckDue({ lastStatus: "ONLINE", lastHealthCheck: checked }, 1, at)).toBe(true);
    });
});

describe("the interval of a connection", () => {
    it("follows the setting while the connection has none of its own", () => {
        expect(connectionHealthInterval({}, 5)).toBe(5);
    });

    it("takes the interval the connection sets", () => {
        expect(connectionHealthInterval({ [HEALTH_INTERVAL_KEY]: 30 }, 5)).toBe(30);
    });

    it("ignores an interval out of range or not a whole number", () => {
        expect(connectionHealthInterval({ [HEALTH_INTERVAL_KEY]: 0 }, 5)).toBe(5);
        expect(connectionHealthInterval({ [HEALTH_INTERVAL_KEY]: 2.5 }, 5)).toBe(5);
        expect(connectionHealthInterval({ [HEALTH_INTERVAL_KEY]: 99_999 }, 5)).toBe(5);
        expect(connectionHealthInterval({ [HEALTH_INTERVAL_KEY]: "abc" }, 5)).toBe(5);
    });

    it("reads a number sent as text", () => {
        expect(healthIntervalOf("15")).toBe(15);
    });

    it("refuses to store an interval that is no whole number of minutes in range", () => {
        expect(healthIntervalRefusal({ [HEALTH_INTERVAL_KEY]: 0 })).toMatch(/whole number of minutes/);
        expect(healthIntervalRefusal({ [HEALTH_INTERVAL_KEY]: "soon" })).toMatch(/whole number of minutes/);
        expect(healthIntervalRefusal({ [HEALTH_INTERVAL_KEY]: 10 })).toBeNull();
        expect(healthIntervalRefusal({})).toBeNull();
        expect(healthIntervalRefusal(null)).toBeNull();
    });
});

describe("the second of the minute a check starts at", () => {
    const window = { spread: true, start: 5, end: 30 };

    it("stays the same for a connection, check after check", () => {
        expect(healthCheckSecond("cm123", window)).toBe(healthCheckSecond("cm123", window));
    });

    it("lies inside the window for every connection", () => {
        for (let i = 0; i < 500; i++) {
            const second = healthCheckSecond(`connection-${i}`, window);
            expect(second).toBeGreaterThanOrEqual(5);
            expect(second).toBeLessThanOrEqual(30);
        }
    });

    it("spreads connections over the window instead of one second", () => {
        const seconds = new Set(Array.from({ length: 200 }, (_, i) => healthCheckSecond(`connection-${i}`, window)));
        expect(seconds.size).toBeGreaterThan(15);
    });

    it("starts every check at the full minute when spreading is off", () => {
        expect(healthCheckSecond("cm123", { ...window, spread: false })).toBe(0);
    });

    it("puts a window given the wrong way round in order and inside the minute", () => {
        expect(normalizeHealthWindow({ spread: true, start: 40, end: 10 })).toEqual({ spread: true, start: 10, end: 40 });
        expect(normalizeHealthWindow({ spread: true, start: -3, end: 99 })).toEqual({ spread: true, start: 0, end: 59 });
    });
});

describe("the wait until that second", () => {
    it("waits from the tick to the second of the connection", () => {
        expect(delayUntilSecond(25, new Date("2026-11-29T12:00:00.250Z"))).toBe(24_750);
    });

    it("starts at once when the second has passed already", () => {
        expect(delayUntilSecond(5, new Date("2026-11-29T12:00:09.000Z"))).toBe(0);
    });
});
