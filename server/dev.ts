/**
 * The server of `pnpm dev`: the same path a request takes in the image, with Next.js in dev mode
 * behind src/server. Plain HTTP on PORT, 3000 by default, and the next free port when that one is
 * taken, so several checkouts can run side by side.
 *
 *   pnpm dev -p 3001      on another port, and only on that one
 *   pnpm dev -H 127.0.0.1 on one address
 */

import { createServer, type RequestListener, type Server } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

import next from "next";

import { createAddressStep } from "./address-step";
import { loadDevApp } from "./dev-loader";
import { stopOnSignal } from "./stop-on-signal";

const root = path.resolve(__dirname, "..");
const PORTS_TO_TRY = 20;

/** Reads the `.env` files the way Next.js does, with the package Next.js brings along. */
const { loadEnvConfig } = createRequire(require.resolve("next/package.json"))("@next/env") as { loadEnvConfig: (dir: string, dev: boolean) => unknown };

/** Listens on the port, or on the next free one unless it was asked for by name. */
async function listen(server: Server, port: number, hostname: string | undefined, fixed: boolean): Promise<number> {
    for (let attempt = port; ; attempt++) {
        try {
            await new Promise<void>((resolve, reject) => {
                server.once("error", reject);
                server.listen(attempt, hostname, () => {
                    server.off("error", reject);
                    resolve();
                });
            });
            return attempt;
        } catch (error: unknown) {
            if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || fixed || attempt >= port + PORTS_TO_TRY) throw error;
            console.warn(`[Server] Port ${attempt} is in use, trying ${attempt + 1}`);
        }
    }
}

async function main(): Promise<void> {
    (process.env as Record<string, string | undefined>).NODE_ENV = "development";
    process.chdir(root);
    loadEnvConfig(root, true);

    const { values } = parseArgs({ options: { port: { type: "string", short: "p" }, hostname: { type: "string", short: "H" } } });
    const setAddress = createAddressStep();

    // The port is taken first, since Next.js wants to know it. Nobody is answered before the app is ready.
    const ready: { handle?: RequestListener } = {};
    const server = createServer((req, res) => {
        if (ready.handle) return ready.handle(req, res);
        res.writeHead(503, { "Retry-After": "2" }).end("DBackup is starting");
    });
    const port = await listen(server, Number(values.port ?? process.env.PORT ?? 3000), values.hostname, values.port !== undefined);

    const app = next({ dev: true, dir: root, hostname: values.hostname ?? "localhost", port, httpServer: server });
    await app.prepare();
    server.on("upgrade", app.getUpgradeHandler());

    const dev = await loadDevApp(root, app.getRequestHandler());
    await dev.start();
    ready.handle = (req, res) => {
        setAddress(req);
        dev.handle(req, res);
    };
    console.log(`[Server] DBackup ready on http://${values.hostname ?? "localhost"}:${port}`);

    for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => stopOnSignal(server));
}

main().catch((error: unknown) => {
    console.error("[Server] Failed to start:", error);
    process.exit(1);
});
