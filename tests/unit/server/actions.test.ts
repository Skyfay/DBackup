// @vitest-environment node
/**
 * The actions of the pages over the network: what an action gets, what the page gets back, and that
 * every file of `src/client/actions` asks for actions the server has.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onPagesChanged } from "@/client/page-changes";
import { RemoteActionError, remoteActions } from "@/client/remote-actions";
import { AuthenticationError, PermissionError } from "@/lib/logging/errors";
import { setResponseCookie } from "@/lib/server/response-cookies";
import { ACTION_MODULES } from "@/server/actions";
import { actionRoutes } from "@/server/routes/actions";
import { serveRoutes } from "./serve-routes";

const errors = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: {} }));
vi.mock("@/lib/logging/logger", () => ({ logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: errors, debug: vi.fn() }) } }));
vi.mock("@/lib/server/unauthorized", () => ({ unauthorized: async () => Response.json({ success: false, error: "Unauthorized" }, { status: 401 }) }));
const probe = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/server/actions/storage/lock", () => ({ lockBackup: (...args: unknown[]) => probe.save(...args) }));

const ADDRESS = "/api/app/storage/lock/lockBackup";
const send = serveRoutes(actionRoutes);

/** The browser and the server in one process. */
const connect = () => vi.stubGlobal("fetch", async (url: string, init: RequestInit) => send(init.method!, url, { body: init.body as string, headers: init.headers as Record<string, string> }));

beforeEach(() => {
    probe.save.mockReset();
    errors.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("an action called by a page", () => {
    const { call, change } = remoteActions<{ lockBackup: (...args: unknown[]) => Promise<unknown> }>("storage/lock");
    beforeEach(connect);

    it("gets its arguments in their order, one left out as undefined and null as null", async () => {
        probe.save.mockResolvedValue({ success: true, data: { at: new Date("2027-01-01T10:00:00Z") } });
        const answer = await call("lockBackup")("a", undefined, null, { deep: [1] });
        expect(probe.save).toHaveBeenCalledWith("a", undefined, null, { deep: [1] });
        expect(answer).toEqual({ success: true, data: { at: "2027-01-01T10:00:00.000Z" } });
    });

    it("may answer nothing", async () => {
        await expect(call("lockBackup")()).resolves.toBeUndefined();
        expect(probe.save).toHaveBeenCalledWith();
    });

    it("has the pages read again only when it changed something", async () => {
        const read = vi.fn();
        const stop = onPagesChanged(read);
        probe.save.mockResolvedValue({ success: true });
        await call("lockBackup")();
        expect(read).not.toHaveBeenCalled();
        await change("lockBackup")();
        expect(read).toHaveBeenCalledTimes(1);
        probe.save.mockResolvedValue({ success: false, error: "No" });
        await change("lockBackup")();
        probe.save.mockRejectedValue(new PermissionError("jobs:write"));
        await expect(change("lockBackup")()).rejects.toThrow(RemoteActionError);
        stop();
        expect(read).toHaveBeenCalledTimes(1);
    });

    it("throws the sentence of a refusal, and a plain one when the action breaks", async () => {
        probe.save.mockRejectedValue(new PermissionError("jobs:write"));
        await expect(call("lockBackup")()).rejects.toMatchObject({ status: 403, message: new PermissionError("jobs:write").message });
        probe.save.mockRejectedValue(new AuthenticationError("expired"));
        await expect(call("lockBackup")()).rejects.toMatchObject({ status: 401 });
        probe.save.mockRejectedValue(new Error("secret path /data"));
        await expect(call("lockBackup")()).rejects.toMatchObject({ status: 500, message: "Something went wrong. The log of DBackup has the details." });
        expect(errors).toHaveBeenCalledTimes(1);
    });
});

describe("the address of an action", () => {
    it("refuses a body that holds no arguments by their place, without calling the action", async () => {
        for (const body of ["", "{broken", "[1]", "null", "\"a\"", "{\"a\":1}", "{\"10\":1}", "{\"-1\":1}", "{\"length\":5}", "{\"__proto__\":1}"]) {
            expect((await send("POST", ADDRESS, { body, headers: { "content-type": "application/json" } })).status, body).toBe(400);
        }
        expect(probe.save).not.toHaveBeenCalled();
    });

    it("refuses what is larger than a megabyte", async () => {
        expect((await send("POST", ADDRESS, { body: { 0: "x".repeat(1024 * 1024) } })).status).toBe(413);
        expect(probe.save).not.toHaveBeenCalled();
    });

    it("answers only a POST", async () => {
        expect((await send("GET", ADDRESS)).status).toBe(404);
        expect((await send("POST", "/api/app/storage/lock/toString", { body: {} })).status).toBe(404);
        expect(probe.save).not.toHaveBeenCalled();
    });

    it("sends the cookies the action sets with its own answer only", async () => {
        probe.save.mockImplementation(async (name: string) => {
            setResponseCookie({ name, value: "a b;c", path: "/x", maxAge: 60, secure: true });
            return { success: true };
        });
        const [one, two] = await Promise.all(["one", "two"].map((name) => send("POST", ADDRESS, { body: { 0: name } })));
        expect(one.headers.getSetCookie()).toEqual(["one=a%20b%3Bc; Path=/x; Max-Age=60; HttpOnly; SameSite=Lax; Secure"]);
        expect(two.headers.getSetCookie()).toEqual(["two=a%20b%3Bc; Path=/x; Max-Age=60; HttpOnly; SameSite=Lax; Secure"]);
        expect(() => setResponseCookie({ name: "a", value: "b", path: "/", maxAge: 1, secure: false })).toThrow();
    });
});

describe("the actions of the browser", () => {
    const CLIENT = path.resolve(__dirname, "../../../src/client/actions");
    const modules = (fs.readdirSync(CLIENT, { recursive: true }) as string[]).filter((file) => file.endsWith(".ts")).map((file) => file.slice(0, -3));

    it("are the ones the server has, each at its own address", async () => {
        const asked: string[] = [];
        vi.stubGlobal("fetch", async (url: string) => {
            asked.push(url);
            return Response.json({ success: true });
        });
        const expected: string[] = [];
        for (const file of modules) {
            const actions = await import(path.join(CLIENT, `${file}.ts`)) as Record<string, () => Promise<unknown>>;
            for (const [name, action] of Object.entries(actions)) {
                expected.push(`/api/app/${file}/${name}`);
                await action();
            }
        }
        expect(asked).toEqual(expected);
        const served = Object.entries(ACTION_MODULES).flatMap(([module, actions]) => Object.keys(actions).map((name) => `/api/app/${module}/${name}`));
        expect(asked.sort()).toEqual(served.sort());
    });
});
