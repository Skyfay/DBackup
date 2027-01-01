/**
 * Starts src/server on a port of its own, with a stand-in for Next.js that answers what it was
 * asked, for the tests that send real requests through it.
 */
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Seen {
    method?: string;
    url?: string;
    headers: IncomingHttpHeaders;
}

export interface Answer {
    status: number;
    headers: IncomingHttpHeaders;
    body: string;
}

export interface RunningApp {
    port: number;
    /** The requests the stand-in for Next.js got. */
    next: Seen[];
    /** Sends the target as written, which fetch would clean up first. */
    send: (target: string, options?: { method?: string; headers?: Record<string, string>; body?: string | Buffer; chunks?: Buffer[] }) => Promise<Answer>;
    stop: () => Promise<void>;
}

/** Reads the whole body, as the routes of Next.js do, and answers 200 with its size. */
async function standIn(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let size = 0;
    for await (const chunk of req) size += (chunk as Buffer).length;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ from: "next", size }));
}

export async function startApp(answer: typeof standIn = standIn): Promise<RunningApp> {
    const { createServerApp } = await import("@/server/app");
    const next: Seen[] = [];
    const app = await createServerApp(async (req, res) => {
        next.push({ method: req.method, url: req.url, headers: { ...req.headers } });
        await answer(req, res);
    });
    const server = createServer(app.handle);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    return {
        port,
        next,
        send: (target, { method = "GET", headers = {}, body, chunks } = {}) => new Promise((resolve, reject) => {
            const length = body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) };
            const req = httpRequest({ host: "127.0.0.1", port, path: target, method, headers: { ...length, ...headers }, agent: false }, (res) => {
                const parts: Buffer[] = [];
                res.on("data", (part: Buffer) => parts.push(part));
                res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts).toString() }));
                res.on("error", reject);
            });
            // The server may answer and hang up before it took the whole body.
            req.on("error", (error: NodeJS.ErrnoException) => { if (!["EPIPE", "ECONNRESET"].includes(error.code ?? "")) reject(error); });
            for (const chunk of chunks ?? []) req.write(chunk);
            req.end(body);
        }),
        stop: async () => {
            server.closeAllConnections();
            await new Promise<void>((resolve) => server.close(() => resolve()));
            await app.close();
        },
    };
}

/** The limiters live on the process, so a test starts with fresh counters and the defaults. */
export function freshLimiters(): void {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for("dbackup.rateLimiters")];
}
