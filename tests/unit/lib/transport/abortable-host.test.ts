// @vitest-environment node
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@/lib/testing/fake-host";
import { FORCE_KILL_AFTER_MS, stopOnAbort, withHostSignal } from "@/lib/transport/abortable-host";
import { DirectHost } from "@/lib/transport/direct-host";
import type { ExecOptions } from "@/lib/transport/types";

const cancelled = new Error("cancelled");

describe("a host under the signal of a run", () => {
    // Real processes, like the tests of DirectHost.
    it("ends a command that is running", async () => {
        const controller = new AbortController();
        const host = withHostSignal(new DirectHost(), controller.signal);

        const proc = await host.spawn(["sleep", "30"]);
        controller.abort(cancelled);

        expect(await proc.exit()).toEqual({ code: null, signal: "SIGTERM" });
    });

    it("rejects a buffered command with the reason, so no adapter reads the end as a result", async () => {
        const controller = new AbortController();
        const host = withHostSignal(new DirectHost(), controller.signal);

        const running = host.exec(["sleep", "30"]);
        setTimeout(() => controller.abort(cancelled), 50);

        await expect(running).rejects.toBe(cancelled);
    });

    it("starts nothing after the abort", async () => {
        const host = withHostSignal(new DirectHost(), AbortSignal.abort(cancelled));
        await expect(host.spawn(["sleep", "30"])).rejects.toBe(cancelled);
    });

    it("keeps the options of a call and shows the signal to a driver", async () => {
        const signal = new AbortController().signal;
        const seen: (ExecOptions | undefined)[] = [];
        const host = withHostSignal(createFakeHost({ onExec: (_argv, options) => void seen.push(options) }), signal);

        await host.exec(["psql"], { env: { PGPASSWORD: "x" } });

        expect(seen).toEqual([{ env: { PGPASSWORD: "x" }, signal }]);
        expect(host.signal).toBe(signal);
    });

    it("stops a copy to the host and leaves no part of it behind", async () => {
        const controller = new AbortController();
        const direct = new DirectHost();
        const removed = vi.spyOn(direct, "removeFile");
        const used = vi.fn();

        const staging = withHostSignal(direct, controller.signal).stageInput(
            process.execPath,
            { transform: () => new PassThrough(), onProgress: () => controller.abort(cancelled) },
            used,
        );

        await expect(staging).rejects.toThrow();
        expect(used).not.toHaveBeenCalled();
        expect(removed).toHaveBeenCalledTimes(1);
        expect(await direct.stat(removed.mock.calls[0][0])).toBeNull();
    });

    it("still cleans up after the abort", async () => {
        const fake = createFakeHost();
        await withHostSignal(fake, AbortSignal.abort(cancelled)).removeFile("/srv/shop.bak");
        expect(fake.calls.removed).toEqual(["/srv/shop.bak"]);
    });
});

describe("ending a process on an abort", () => {
    afterEach(() => vi.useRealTimers());

    it("forces a process that ignores the first signal", () => {
        vi.useFakeTimers();
        const controller = new AbortController();
        const [terminate, force] = [vi.fn(), vi.fn()];
        stopOnAbort(controller.signal, terminate, force);

        controller.abort();
        expect(terminate).toHaveBeenCalledTimes(1);
        expect(force).not.toHaveBeenCalled();

        vi.advanceTimersByTime(FORCE_KILL_AFTER_MS);
        expect(force).toHaveBeenCalledTimes(1);
    });

    it("sends nothing to a process that ended", () => {
        vi.useFakeTimers();
        const controller = new AbortController();
        const [terminate, force] = [vi.fn(), vi.fn()];

        stopOnAbort(controller.signal, terminate, force)();
        controller.abort();
        vi.advanceTimersByTime(FORCE_KILL_AFTER_MS);

        expect(terminate).not.toHaveBeenCalled();
        expect(force).not.toHaveBeenCalled();
    });
});
