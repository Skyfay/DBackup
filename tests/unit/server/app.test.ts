// @vitest-environment node
/** How src/server takes requests, limits their bodies and hands them to the routes. */
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_BODY_BYTES } from "@/server/hooks/body-limit";
import { addRequestScope } from "@/server/hooks/request-scope";
import { requestPath } from "@/server/request-path";
import { requestHeaders } from "@/lib/server/request-headers";
import { connect } from "node:net";
import { freshLimiters, startApp, type RunningApp } from "./server-app";

const authHandler = vi.hoisted(() => vi.fn(async (_request: Request) => Response.json({ from: "auth" })));
vi.mock("@/lib/auth", () => ({ auth: { handler: authHandler } }));

const MB = 1024 * 1024;
let app: RunningApp;

beforeEach(async () => {
    freshLimiters();
    authHandler.mockReset();
    authHandler.mockImplementation(async () => Response.json({ from: "auth" }));
    app = await startApp();
});

afterEach(async () => {
    await app.stop();
});

describe("a request no route takes", () => {
    it("is answered however long its address is, and its body is left unread", async () => {
        expect((await app.send(`/api/${"a".repeat(8000)}`)).status).toBe(404);
        expect((await app.send("/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{broken" })).status).toBe(404);
        expect((await app.send("/login", { method: "POST", body: Buffer.alloc(30 * MB) })).status).toBe(404);
    });
});

describe("a body", () => {
    const post = { method: "POST", headers: { "content-type": "application/json" } };

    it("above the limit is cut off while it is read, with a length and without", async () => {
        authHandler.mockImplementation(async (request) => Response.json({ size: (await request.arrayBuffer()).byteLength }));
        const chunks = Array.from({ length: 30 }, () => Buffer.alloc(MB));
        expect((await app.send("/api/auth/sign-up/email", { ...post, chunks })).status).toBe(413);
        expect((await app.send("/api/auth/sign-up/email", { ...post, body: Buffer.alloc(30 * MB) })).status).toBe(413);
        expect((await app.send("/api/health")).status).toBe(200);
    });

    it("above the limit never reaches its reader as a whole one, and no client holds the connection open", async () => {
        const read = vi.fn();
        authHandler.mockImplementation(async (request) => {
            await request.arrayBuffer().then(() => read("whole"), () => read("error"));
            return Response.json({});
        });
        expect((await app.send("/api/auth/sign-up/email", { ...post, body: Buffer.alloc(30 * MB) })).status).toBe(413);
        await vi.waitFor(() => expect(read).toHaveBeenCalledWith("error"));

        // A client that stops in the middle of its body.
        const socket = connect(app.port, "127.0.0.1");
        const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
        let answer = "";
        socket.on("data", (part) => { answer += part; }).on("error", () => {});
        socket.write(`POST /api/auth/sign-up/email HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${30 * MB}\r\n\r\n`);
        socket.write(Buffer.alloc(MAX_BODY_BYTES + MB));
        await closed;
        expect(answer).toContain("413");
        expect(read.mock.calls).toEqual([["error"], ["error"]]);
    });

    it("a route refuses by its length gets the answer of that route", async () => {
        authHandler.mockImplementation(async () => Response.json({ error: "larger than 10 MB" }, { status: 413 }));
        const answer = await app.send("/api/auth/sign-up/email", { ...post, body: Buffer.alloc(30 * MB) });
        expect(answer.body).toContain("larger than 10 MB");
    });

    it("up to the limit arrives whole", async () => {
        authHandler.mockImplementation(async (request) => Response.json({ size: (await request.arrayBuffer()).byteLength }));
        const answer = await app.send("/api/auth/sign-up/email", { ...post, body: Buffer.alloc(MAX_BODY_BYTES) });
        expect(JSON.parse(answer.body).size).toBe(MAX_BODY_BYTES);
    });
});

describe("a HEAD request", () => {
    it("gets the status and the headers of the GET, as a monitor asks for them", async () => {
        const answer = await app.send("/api/auth/get-session", { method: "HEAD" });
        expect(answer).toMatchObject({ status: 200, body: "" });
        expect(answer.headers["content-type"]).toContain("application/json");

        authHandler.mockImplementation(async () => new Response(null, { status: 404, headers: { "x-from": "route" } }));
        expect(await app.send("/api/auth/get-session", { method: "HEAD" })).toMatchObject({ status: 404, body: "", headers: { "x-from": "route" } });
    });

    it("cancels the body, so nothing is read for nobody", async () => {
        const cancelled = vi.fn();
        authHandler.mockImplementation(async () => new Response(new ReadableStream({ cancel: cancelled }), { headers: { "content-length": "4096" } }));
        const answer = await app.send("/api/auth/get-session", { method: "HEAD" });
        expect(answer).toMatchObject({ status: 200, headers: { "content-length": "4096" } });
        expect(cancelled).toHaveBeenCalled();
    });
});

describe("the routes of better-auth", () => {
    it("get a standard request, and their answer keeps every cookie", async () => {
        let body = "";
        authHandler.mockImplementation(async (request) => {
            body = await request.text();
            const headers = new Headers({ location: "/x" });
            headers.append("set-cookie", "a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT");
            headers.append("set-cookie", "b=2; HttpOnly");
            return new Response(null, { status: 302, headers });
        });
        const answer = await app.send("/api/auth/sso/callback/p1?code=1&state=a%2Fb", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", host: "backup.example:3000" }, body: "code=1" });
        expect(answer.status).toBe(302);
        expect(answer.headers["set-cookie"]).toEqual(["a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT", "b=2; HttpOnly"]);
        expect(answer.headers["x-frame-options"]).toBe("DENY");
        expect(authHandler.mock.calls[0][0].url).toBe("http://backup.example:3000/api/auth/sso/callback/p1?code=1&state=a%2Fb");
        expect(body).toBe("code=1");
    });

    it("answer a failure with a fixed sentence", async () => {
        authHandler.mockImplementation(async () => { throw new Error("secret path /data"); });
        const answer = await app.send("/api/auth/get-session");
        expect(answer.status).toBe(500);
        expect(answer.body).not.toContain("secret");
    });

    it("work with a host no address can hold", async () => {
        expect((await app.send("/api/auth/get-session", { headers: { host: "a b" } })).status).toBe(200);
        expect(authHandler.mock.calls[0][0].url).toBe("http://localhost/api/auth/get-session");
    });
});

describe("the headers of the request", () => {
    it("answer inside a handler, also after Fastify read a body, and for each request its own", async () => {
        const fastify = Fastify();
        addRequestScope(fastify);
        fastify.post("/who", async () => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            return { who: (await requestHeaders()).get("x-who") };
        });
        const answers = await Promise.all(["a", "b", "c"].map((who) => fastify.inject({ method: "POST", url: "/who", headers: { "x-who": who }, payload: { x: 1 } })));
        expect(answers.map((answer) => answer.json().who)).toEqual(["a", "b", "c"]);
        await fastify.close();
    });

    it("throw outside a request, so a task never acts for whoever asked last", async () => {
        await expect(requestHeaders()).rejects.toThrow();
    });
});

describe("the path the checks go by", () => {
    it.each([
        ["/api/jobs?x=/api/auth", "/api/jobs"],
        ["//api//jobs", "/api/jobs"],
        ["/api\\jobs", "/api/jobs"],
        ["/%61pi/jobs", "/api/jobs"],
        ["/a/../api/jobs", "/api/jobs"],
        ["/a/%2e%2e%2fapi/jobs", "/api/jobs"],
        ["http://host:1/api/jobs#x", "/api/jobs"],
        ["/%zz", "/%zz"],
        ["", "/"],
    ])("of %s is %s", (sent, expected) => {
        expect(requestPath(sent)).toBe(expected);
    });
});
