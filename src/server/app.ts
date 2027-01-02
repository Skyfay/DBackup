/**
 * The server every request reaches first, built with Fastify: the API, the documents of the pages
 * and their files. The sockets, TLS and the address of the client belong to `custom-server.ts` and
 * `server/dev.ts`, which call `handle` for each request.
 */

// First, the modules below read the environment while they load.
import "@/lib/server/env-settled";

import { Server, type IncomingMessage, type ServerResponse } from "node:http";
import fastifyCompress from "@fastify/compress";
import Fastify, { type FastifyInstance } from "fastify";

import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { runAsSystem } from "@/lib/tenant/context";
import type { ClientFiles } from "./client-files";
import { bodyLimit } from "./hooks/body-limit";
import { gate } from "./hooks/gate";
import { securityHeaders } from "./hooks/security-headers";
import { serverRoutes } from "./routes";
import { documentRoutes } from "./routes/documents";

export { builtClient } from "./client-files";

const log = logger.child({ module: "Server" });

/** More than the headers of a request may hold, so no address is too long for the wildcard of the documents. */
const LONGEST_ADDRESS = 64 * 1024;

export interface ServerApp {
    handle: (req: IncomingMessage, res: ServerResponse) => void;
    close: () => Promise<void>;
    /** The Fastify app itself and every route it has, for the tests. */
    fastify: FastifyInstance;
    routes: { method: string; url: string }[];
}

export async function createServerApp(client: ClientFiles): Promise<ServerApp> {
    let handle: ServerApp["handle"] | undefined;
    const app = Fastify({
        logger: false,
        routerOptions: { maxParamLength: LONGEST_ADDRESS },
        // The server that listens belongs to the caller, so Fastify gets one that never does.
        serverFactory: (handler) => {
            handle = handler;
            return new Server();
        },
    });

    const routes: ServerApp["routes"] = [];
    app.addHook("onRoute", (route) => {
        for (const one of [route.method].flat()) routes.push({ method: one, url: route.url });
        // A HEAD answers with the headers of the whole body and reads nothing of it.
        if (route.method === "HEAD") (route as { compress?: false }).compress = false;
    });
    app.addHook("onRequest", securityHeaders);
    app.addHook("onRequest", bodyLimit);
    app.addHook("onRequest", gate);
    // Data and documents only. A backup is compressed already, and the built files have compressed copies.
    app.register(fastifyCompress, { globalDecompression: false, encodings: ["gzip"], customTypes: /^(application\/json|text\/html)\b/ });

    // What went wrong goes to the log. The answer never carries it, since it may name a path or a host.
    app.setErrorHandler((error, _request, reply) => {
        const status = (error as { statusCode?: number }).statusCode ?? 500;
        if (status >= 500) log.error("Request failed", {}, wrapError(error));
        const sentence = status >= 500 ? "Internal Server Error" : "Bad Request";
        return reply.code(status).send({ success: false, error: sentence, message: sentence });
    });

    serverRoutes(app);
    documentRoutes(app, client);

    await app.ready();
    return { handle: handle!, close: () => app.close(), fastify: app, routes };
}

/** What DBackup does once when its process starts, see `src/lib/server/startup.ts`. */
export async function start(): Promise<void> {
    const { startServer } = await import("@/lib/server/startup");
    // Recovery, the scheduler and the checks at start act for every tenant.
    await runAsSystem(startServer);
}
