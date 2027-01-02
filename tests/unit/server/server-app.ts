/**
 * Starts src/server on a port of its own, with a few files in place of the build of the pages, for
 * the tests that send real requests through it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { ClientFiles } from "@/server/client-files";

export interface Answer {
    status: number;
    headers: IncomingHttpHeaders;
    body: string;
}

export interface RunningApp {
    port: number;
    /** Sends the target as written, which fetch would clean up first. */
    send: (target: string, options?: { method?: string; headers?: Record<string, string>; body?: string | Buffer; chunks?: Buffer[] }) => Promise<Answer>;
    stop: () => Promise<void>;
}

/** For a test that asks for no page and no file. */
export const NO_CLIENT: ClientFiles = { dir: path.join(process.cwd(), "public"), head: () => "" };

/** The files of a build in a folder of their own, by their path. */
export function clientFiles(files: Record<string, string>): { client: ClientFiles; remove: () => void } {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dbackup-client-"));
    for (const [name, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        writeFileSync(path.join(dir, name), content);
    }
    return { client: { dir, head: (page) => `<!-- the tags of ${page} -->` }, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function startApp(files: Record<string, string> = { "assets/a.js": "start()" }): Promise<RunningApp> {
    const { createServerApp } = await import("@/server/app");
    const { client, remove } = clientFiles(files);
    const app = await createServerApp(client);
    const server = createServer(app.handle);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    return {
        port,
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
            let answered = false;
            req.on("response", () => { answered = true; });
            // Without an answer by then none comes.
            req.on("close", () => { if (!answered) reject(new Error("The server hung up without an answer")); });
            for (const chunk of chunks ?? []) req.write(chunk);
            req.end(body);
        }),
        stop: async () => {
            server.closeAllConnections();
            await new Promise<void>((resolve) => server.close(() => resolve()));
            await app.close();
            remove();
        },
    };
}

/** The limiters live on the process, so a test starts with fresh counters and the defaults. */
export function freshLimiters(): void {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for("dbackup.rateLimiters")];
}
