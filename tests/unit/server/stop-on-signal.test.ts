// @vitest-environment node
/**
 * The custom server used to end the process as soon as its connections were closed, about 20 ms
 * after the signal, so a `docker stop` cut off every running backup.
 */
import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHUTDOWN_STATE_KEY, stopOnSignal } from "../../../server/stop-on-signal";

vi.mock("@/lib/logging/logger", () => ({
    logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));

const runs = vi.hoisted(() => ({ running: 0 }));

vi.mock("@/lib/prisma", () => ({
    default: {
        execution: {
            count: vi.fn(async ({ where }: { where: { status: string } }) => (where.status === "Running" ? runs.running : 0)),
            updateMany: vi.fn(async () => ({ count: 0 })),
        },
        $disconnect: vi.fn(async () => undefined),
    },
}));

vi.mock("@/lib/server/scheduler", () => ({ scheduler: { stopAll: vi.fn() } }));

const globals = globalThis as Record<symbol, unknown>;
const STATE = Symbol.for(SHUTDOWN_STATE_KEY);

describe("the custom server on a signal", () => {
    let server: Server;
    let listeners: Record<string, () => void>;
    let exit: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
        vi.resetModules();
        delete globals[STATE];
        runs.running = 0;
        listeners = {};
        vi.spyOn(process, "on").mockImplementation(((event: string, listener: () => void) => {
            listeners[event] = listener;
            return process;
        }) as never);
        exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
        server = createServer();
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        delete globals[STATE];
        server.close();
    });

    const closed = () => new Promise<void>((resolve) => server.once("close", resolve));

    it("closes its connections and leaves the process running while a backup still runs", async () => {
        const { registerShutdownHandlers } = await import("@/lib/server/shutdown");
        registerShutdownHandlers();
        runs.running = 1;
        vi.useFakeTimers({ toFake: ["setTimeout"] });

        const close = closed();
        listeners.SIGTERM();
        stopOnSignal(server);
        await close;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(server.listening).toBe(false);
        expect(exit).not.toHaveBeenCalled();

        runs.running = 0;
        await vi.advanceTimersByTimeAsync(2_000);
        expect(exit).toHaveBeenCalledTimes(1);
        expect(exit).toHaveBeenCalledWith(0);
    });

    it("ends the process itself when the app registered no shutdown, like while it still starts", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout"] });
        stopOnSignal(server);
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    });
});
