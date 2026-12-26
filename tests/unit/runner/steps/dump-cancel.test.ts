// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/adapters/config-resolver", () => ({ resolveAdapterConfig: async () => ({ connectionMode: "direct" }) }));

import { dumpDatabases } from "@/lib/runner/steps/dump-databases";
import { endedByAbort } from "@/lib/runner/steps/dump-helpers";
import type { DumpState, RunnerContext } from "@/lib/runner/types";
import type { ExecutionHost } from "@/lib/transport";

const cancelled = new Error("cancelled");

describe("cancelling a run while it dumps a database", () => {
    let workDir: string;
    beforeEach(async () => { workDir = await mkdtemp(join(os.tmpdir(), "dump-cancel-")); });
    afterEach(async () => { await rm(workDir, { recursive: true, force: true }); });

    it("ends the command of the dump and starts no further one", async () => {
        const controller = new AbortController();
        const ended: unknown[] = [];
        const dumped: string[] = [];
        let dumps: DumpState[] = [];
        const ctx = {
            job: { source: { adapterId: "postgres" }, databases: JSON.stringify(["shop", "inventory"]) },
            sourceAdapter: {
                id: "postgres",
                dumpOne: async (_config: unknown, name: string, _dest: string, host: ExecutionHost) => {
                    dumped.push(name);
                    // A real process, which only the abort ends before the test times out.
                    const proc = await host.spawn(["sleep", "60"]);
                    controller.abort(cancelled);
                    ended.push(await proc.exit());
                    throw new Error("pg_dump exited with code null");
                },
            },
            abortSignal: controller.signal,
            log: vi.fn(),
            setStage: vi.fn(),
            updateDetail: vi.fn(),
            updateStageProgress: vi.fn(),
            setDumps: (states: DumpState[]) => { dumps = states; },
        } as unknown as RunnerContext;

        await expect(dumpDatabases(ctx, workDir)).rejects.toBe(cancelled);

        expect(ended).toEqual([{ code: null, signal: "SIGTERM" }]);
        expect(dumped).toEqual(["shop"]);
        expect(dumps.map((dump) => dump.state)).toEqual(["failed", "waiting"]);
    });
});

describe("waiting for a dump of a cancelled run", () => {
    afterEach(() => { vi.useRealTimers(); });

    it("gives up on a dump that cannot be ended, like an export at a cloud provider", async () => {
        vi.useFakeTimers();
        const controller = new AbortController();
        const settled = expect(endedByAbort(new Promise(() => {}), controller.signal)).rejects.toBe(cancelled);
        controller.abort(cancelled);
        await vi.advanceTimersByTimeAsync(10_000);
        await settled;
    });

    it("counts a dump that finished after the cancel as cancelled", async () => {
        const controller = new AbortController();
        const dump = new Promise((resolve) => setTimeout(resolve, 20));
        controller.abort(cancelled);
        await expect(endedByAbort(dump, controller.signal)).rejects.toBe(cancelled);
    });

    it("hands on the result and the error of a dump nobody cancelled", async () => {
        const { signal } = new AbortController();
        await expect(endedByAbort(Promise.resolve(7), signal)).resolves.toBe(7);
        await expect(endedByAbort(Promise.reject(new Error("no access")), signal)).rejects.toThrow("no access");
    });
});
