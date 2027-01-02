/**
 * Between the requests of Node and the standard `Request` the routes work with. Fastify sends a
 * standard `Response` by itself, its stream and every cookie included.
 */

import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { TLSSocket } from "node:tls";
import type { FastifyInstance, FastifyRequest } from "fastify";

import { withoutHost } from "./request-path";

/** How the client reached the server itself, whatever a proxy in front says. */
export function socketProtocol(raw: IncomingMessage): "https" | "http" {
    return (raw.socket as Partial<TLSSocket>).encrypted ? "https" : "http";
}

export function webHeaders(raw: IncomingMessage): Headers {
    const headers = new Headers();
    for (const [name, value] of Object.entries(raw.headers)) {
        if (value === undefined) continue;
        for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
    }
    return headers;
}

/** The address a request was sent to. The host is what the client wrote, so nothing is decided by it. */
function webUrl(raw: IncomingMessage): string {
    const origin = `${socketProtocol(raw)}://`;
    const target = withoutHost(raw.url ?? "/");
    const own = `${origin}${raw.headers.host}${target}`;
    return URL.canParse(own) ? own : `${origin}localhost${target}`;
}

/** Keeps Fastify from reading the bodies of a scope, for routes that hand the request on as it came. */
export function leaveBodyUnread(scope: FastifyInstance): void {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, _payload, done) => done(null));
}

/**
 * Answers a HEAD with what the GET answers, without its body. Fastify registers the HEAD beside every
 * GET, but measures the body of a `Response` as if it were text, and the request ends with 500. Here
 * the status and the headers are taken over and the body is cancelled, so a download lets go of its file.
 */
export function answerHead(scope: FastifyInstance): void {
    scope.addHook("onSend", async (request, reply, payload) => {
        if (request.method !== "HEAD" || !(payload instanceof Response)) return payload;
        reply.code(payload.status);
        for (const [name, value] of payload.headers) reply.header(name, value);
        return payload.body ?? new ReadableStream();
    });
}

/** The standard request of a route in a scope with `leaveBodyUnread`. */
export function webRequest(request: FastifyRequest): Request {
    const raw = request.raw;
    const sendsBody = raw.headers["transfer-encoding"] !== undefined || Number(raw.headers["content-length"]) > 0;
    const init: RequestInit & { duplex?: "half" } = { method: raw.method, headers: webHeaders(raw) };
    if (sendsBody && raw.method !== "GET" && raw.method !== "HEAD") {
        const body: NodeReadableStream = Readable.toWeb(raw);
        init.body = body as unknown as ReadableStream;
        init.duplex = "half";
    }
    return new Request(webUrl(raw), init);
}
