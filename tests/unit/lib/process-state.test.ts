// @vitest-environment node
/**
 * A build loads most modules once per bundle. `vi.resetModules` and a second import give the tests
 * such a second copy, and what one copy notes has to hold in the other.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ default: {} }));

import { processState } from "@/lib/core/process-state";
import { forgetProcessState } from "@/lib/testing/process-state";

/** Two copies of a module, as the scheduler and a page each have one. */
async function twoCopies<T>(load: () => Promise<T>): Promise<[T, T]> {
    vi.resetModules();
    const first = await load();
    vi.resetModules();
    const second = await load();
    expect(second).not.toBe(first);
    return [first, second];
}

afterEach(() => {
    forgetProcessState();
});

describe("processState", () => {
    it("makes the state once and hands every caller the same object", () => {
        const create = vi.fn(() => new Map<string, number>());
        const first = processState("test.once", create);
        first.set("a", 1);
        expect(processState("test.once", create).get("a")).toBe(1);
        expect(create).toHaveBeenCalledTimes(1);
    });
});

describe("state of a module loaded twice", () => {
    it("counts the temporary space a restore of the other copy was promised", async () => {
        const [scheduler, route] = await twoCopies(() => import("@/services/restore/temp-space"));
        const space = await scheduler.reserveTempSpace([4096], 1);
        expect(route.promisedTempSpace()).toBe(4096);
        space.release();
        expect(route.promisedTempSpace()).toBe(0);
    });

    it("refuses a second test message of a shared channel sent from another page", async () => {
        const [page, action] = await twoCopies(() => import("@/services/sharing/channel-test-limit"));
        expect(page.claimChannelTest("tenant", "channel", 1_000)).toBe(true);
        expect(action.claimChannelTest("tenant", "channel", 2_000)).toBe(false);
    });

    it("keeps the helper container of a running backup out of the cleanup of another run", async () => {
        const [scheduled, byHand] = await twoCopies(() => import("@/lib/adapters/storage/docker/session"));
        const session = scheduled.registerSession(
            { engine: {} as never, containerId: "helper", stoppedContainers: [], volumes: [], entryCounts: null },
            { close: async () => { } } as never,
        );
        expect(byHand.isLiveContainer("helper")).toBe(true);
        await scheduled.disposeSession(session.id);
        expect(byHand.isLiveContainer("helper")).toBe(false);
    });

    it("lets the index parses of both copies wait for one budget", async () => {
        const [first, second] = await twoCopies(() => import("@/services/backup/index-parse-budget"));
        let finish = () => { };
        const whole = first.parseWithinBudget(Number.MAX_SAFE_INTEGER, () => new Promise<void>((resolve) => { finish = resolve; }));
        const parse = vi.fn(async () => { });
        const waiting = second.parseWithinBudget(Number.MAX_SAFE_INTEGER, parse);
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(parse).not.toHaveBeenCalled();
        finish();
        await Promise.all([whole, waiting]);
        expect(parse).toHaveBeenCalledTimes(1);
    });

    it("forgets the indexes of every copy when the vault changes", async () => {
        const [action, route] = await twoCopies(() => import("@/services/backup/archive-index-service"));
        const cacheOf = (service: unknown) => (service as { cache: Map<string, unknown> }).cache;
        cacheOf(route.archiveIndexService).set("destination::tenant::file", {});
        action.archiveIndexService.clear();
        expect(cacheOf(route.archiveIndexService).size).toBe(0);
    });
});

describe("errors of a module loaded twice", () => {
    it("recognizes an error thrown in another copy, its parents included", async () => {
        const [thrown, caught] = await twoCopies(() => import("@/lib/logging/errors"));
        const error: unknown = new thrown.NotFoundError("Job", "x");
        expect(error instanceof caught.NotFoundError).toBe(true);
        expect(error instanceof caught.ServiceError).toBe(true);
        expect(error instanceof caught.DBackupError).toBe(true);
        expect(error instanceof caught.ValidationError).toBe(false);
        expect(new thrown.ServiceError("s", "o", "m") instanceof caught.NotFoundError).toBe(false);
    });

    it("compares a class without a name of its own as usual", async () => {
        const [thrown, caught] = await twoCopies(() => import("@/lib/logging/errors"));
        class Special extends caught.ValidationError { }
        expect(new Special("x") instanceof Special).toBe(true);
        expect(new Special("x") instanceof thrown.ValidationError).toBe(true);
        expect(new caught.ValidationError("x") instanceof Special).toBe(false);
        expect({ message: "x" } instanceof caught.DBackupError).toBe(false);
    });
});
