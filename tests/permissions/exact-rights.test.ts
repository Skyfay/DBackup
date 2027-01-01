// @vitest-environment node
/**
 * Every row of the matrix against the app: each entry point refuses everyone who lacks one of its
 * rights and lets in whoever holds exactly those. A refusal writes nothing, reaches nothing outside
 * and holds no data of the tenant.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { expectationsOf, isRefusal, problemsOf, reachedTheWork, said } from "./expectations";
import { openHarness, type Harness, type ProbeApp } from "./harness";
import { inputOf } from "./inputs";
import type { RouteInput } from "./inputs/types";
import { entryPoints, readSources, type EntryPoint } from "./inventory";
import { MATRIX } from "./matrix";
import { rowsOf, type Row } from "./matrix/types";

const app: ProbeApp = vi.hoisted(() => ({
    client: undefined as unknown,
    headers: new Headers(),
    session: null as unknown,
    fetched: [] as string[],
    spawned: [] as string[],
    blockProcesses: false,
    trace: () => undefined,
}));
vi.mock("@/lib/logging/logger", () => ({
    logger: {
        child: () => ({
            info: vi.fn(), warn: vi.fn(), debug: vi.fn(),
            // An answer says only that the log has the details, so a failed test shows them.
            error: (message: string, _context?: unknown, error?: unknown) => { app.trace()?.errors.push(`${message}${error instanceof Error ? `, ${error.message}` : ""}`.slice(0, 300)); },
        }),
    },
}));
vi.mock("@/lib/prisma", () => ({ get default() { return app.client; }, withOwnConnection: (run: (client: unknown) => unknown) => run(app.client) }));
vi.mock("@/lib/server/request-headers", () => ({
    requestHeaders: async () => app.headers,
    runWithRequestHeaders: (_own: unknown, run: () => unknown) => run(),
}));
// The session of the caller. Every other use of the sign-in library is noted as leaving, the work
// of a change of a password or of a two-factor method is done by it.
vi.mock("@/lib/auth", () => ({
    auth: {
        get $context() {
            app.trace()?.outside.push("auth.$context");
            return Promise.reject(new Error("auth.$context is not available in this test"));
        },
        api: new Proxy({}, {
            get: (_target, name) => name === "getSession"
                ? async () => app.session
                : async () => {
                    app.trace()?.outside.push(`auth.api.${String(name)}`);
                    throw new Error(`auth.api.${String(name)} is not available in this test`);
                },
        }),
    },
}));
vi.mock("child_process", async (importOriginal) => {
    const original = await importOriginal<typeof import("child_process")>();
    const guard = <F extends (...args: never[]) => unknown>(name: string, fn: F) => ((...args: unknown[]) => {
        if (!app.blockProcesses) return (fn as unknown as (...inner: unknown[]) => unknown)(...args);
        app.spawned.push(`${name} ${String(args[0])}`);
        throw new Error("no processes in this test");
    }) as unknown as F;
    const wrapped = {
        ...original,
        spawn: guard("spawn", original.spawn), spawnSync: guard("spawnSync", original.spawnSync),
        exec: guard("exec", original.exec), execSync: guard("execSync", original.execSync),
        execFile: guard("execFile", original.execFile), execFileSync: guard("execFileSync", original.execFileSync),
        fork: guard("fork", original.fork),
    };
    return { ...wrapped, default: wrapped };
});
vi.mock("@/lib/server/scheduler", () => ({ scheduler: { refresh: vi.fn(async () => undefined) } }));
vi.mock("@/lib/server/restart", () => ({ restartSoon: vi.fn() }));
vi.mock("@/lib/execution/queue-manager", () => ({ processQueue: vi.fn(async () => undefined) }));
// Notes every refusal of a check, so an answer that passes its message on is recognised.
vi.mock("@/lib/logging/errors", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/lib/logging/errors")>();
    class PermissionError extends original.PermissionError {
        constructor(...args: ConstructorParameters<typeof original.PermissionError>) {
            super(...args);
            app.trace()?.refusals.push(this.message);
        }
    }
    return { ...original, PermissionError };
});

let harness: Harness;
const points = new Map(entryPoints(readSources()).map((entry) => [entry.key, entry]));

/** Calls an entry point as everyone a row speaks about, and says what does not keep to it. */
async function check(key: string, variant: string, row: Row): Promise<string[]> {
    const entry = points.get(key);
    if (!entry) return [`${key} does not exist`];
    const input = inputOf(entry, variant);
    const label = variant ? `${key} (${variant})` : key;
    const problems: string[] = [];
    let reached = false;
    for (const expected of expectationsOf(row, entry.kind)) {
        const answer = await harness.call(entry, input, expected.caller, expected.held);
        problems.push(...problemsOf(entry, row, expected, answer), ...answer.undescribed);
        if (expected.want !== "in") continue;
        const worked = reachedTheWork(answer);
        reached ||= worked;
        // Each of them on its own, or a refusal in words of its own would pass as a wrong input.
        if (!worked && !input.stopsEarly && !isRefusal(entry, row, answer)) {
            problems.push(`${expected.who} gets in, but the work does not begin. It needs a better input, or stopsEarly with why: ${said(answer)}`);
        }
    }
    if (reached && input.stopsEarly) problems.push("reaches its work, take out stopsEarly");
    return [...new Set(problems)].map((problem) => `${label}: ${problem}`);
}

beforeAll(async () => {
    harness = await openHarness(app);
}, 120_000);

afterAll(async () => {
    await harness?.close();
});

const NOT_CALLED: Record<string, string> = {
    "GET /api/auth/[...all]": "the sign-in library",
    "POST /api/auth/[...all]": "the sign-in library",
};

describe("the permission matrix", () => {
    it.each(Object.entries(MATRIX))("lets in exactly who the row names: %s", async (_area, area) => {
        const problems: string[] = [];
        for (const [key, value] of Object.entries(area)) {
            if (key in NOT_CALLED) continue;
            for (const [variant, row] of rowsOf(value)) problems.push(...(await check(key, variant, row)));
        }
        expect(problems).toEqual([]);
    }, 300_000);

    // Last, since the database changes from here on. Above, a call ends at its first write, often
    // one of the platform, and a write into a tenant after it would stay unseen.
    it("lets a platform admin in All tenants change no tenant, also after a first write", async () => {
        harness.letWritesThrough();
        const problems: string[] = [];
        for (const [key, value] of Object.values(MATRIX).flatMap((area) => Object.entries(area))) {
            const entry = points.get(key);
            if (!entry || key in NOT_CALLED) continue;
            for (const [variant, row] of rowsOf(value)) {
                const expected = expectationsOf(row, entry.kind).find(({ caller, want }) => caller === "allTenants" && want === "writes nothing");
                if (!expected) continue;
                const answer = await harness.call(entry, inputOf(entry, variant), expected.caller, expected.held);
                problems.push(...problemsOf(entry, row, expected, answer).map((problem) => `${key} ${variant}: ${problem}`));
            }
        }
        expect(problems).toEqual([]);
    }, 300_000);

    // After the writes too, so the answer of a route that changes something is one that did.
    it("answers what the API reference says, also once the work is done", async () => {
        harness.letWritesThrough();
        const problems: string[] = [];
        const routes = Object.values(MATRIX).flatMap((area) => Object.entries(area)).flatMap(([key, value]) => {
            const entry = points.get(key);
            return entry?.kind === "route" && !(key in NOT_CALLED) ? rowsOf(value).map(([variant]) => ({ entry, variant })) : [];
        });
        // What a route deletes is missing for the ones after it, and a name is taken once it was saved.
        const deletes = ({ entry }: { entry: EntryPoint }) => entry.name === "DELETE" || entry.route.endsWith("bulk");
        const ordered = [...routes.filter((route) => !deletes(route)), ...routes.filter(deletes)];
        for (const [index, { entry, variant }] of ordered.entries()) {
            const input = inputOf(entry, variant) as RouteInput;
            const named = input.body && typeof input.body === "object" && "name" in input.body ? { ...input, body: { ...input.body, name: `Probe ${index}` } } : input;
            const answer = await harness.call(entry, named, "platformAdmin", []);
            problems.push(...answer.undescribed);
        }
        expect(problems).toEqual([]);
    }, 300_000);
});
