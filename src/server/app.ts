/**
 * The server every request reaches first, built with Fastify. It answers the routes under
 * `routes/` itself and hands everything else to Next.js, until nothing is left there. The sockets,
 * TLS and the address of the client belong to `custom-server.ts` and `server/dev.ts`, which call
 * `handle` for each request.
 */

import { Server, type IncomingMessage, type ServerResponse } from "node:http";
import Fastify, { type FastifyInstance } from "fastify";

import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { runAsSystem } from "@/lib/tenant/context";
import { bodyLimit } from "./hooks/body-limit";
import { gate } from "./hooks/gate";
import { addRequestScope } from "./hooks/request-scope";
import { securityHeaders } from "./hooks/security-headers";
import { registerNext, type NextHandler } from "./next-scope";
import { authRoutes } from "./routes/auth";
import { healthRoute } from "./routes/health";

const log = logger.child({ module: "Server" });

/** More than the headers of a request may hold, so no address is too long for the wildcard of Next.js. */
const LONGEST_ADDRESS = 64 * 1024;

export interface ServerApp {
    handle: (req: IncomingMessage, res: ServerResponse) => void;
    close: () => Promise<void>;
    /** The Fastify app itself and every route it has, for the tests. */
    fastify: FastifyInstance;
    routes: { method: string; url: string }[];
}

export async function createServerApp(next: NextHandler): Promise<ServerApp> {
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
    app.addHook("onRoute", ({ method, url }) => {
        for (const one of [method].flat()) routes.push({ method: one, url });
    });
    app.addHook("onRequest", securityHeaders);
    app.addHook("onRequest", bodyLimit);
    app.addHook("onRequest", gate);

    // What went wrong goes to the log. The answer never carries it, since it may name a path or a host.
    app.setErrorHandler((error, _request, reply) => {
        const status = (error as { statusCode?: number }).statusCode ?? 500;
        if (status >= 500) log.error("Request failed", {}, wrapError(error));
        return reply.code(status).send({ success: false, error: status >= 500 ? "Internal Server Error" : "Bad Request" });
    });

    app.register(async (scope) => {
        addRequestScope(scope);
        healthRoute(scope);
        authRoutes(scope);
    });
    registerNext(app, next);

    await app.ready();
    return { handle: handle!, close: () => app.close(), fastify: app, routes };
}

/** What DBackup does once when its process starts, see `src/lib/server/startup.ts`. */
export async function start(): Promise<void> {
    const { startServer } = await import("@/lib/server/startup");
    // Recovery, the scheduler and the checks at start act for every tenant.
    await runAsSystem(startServer);
}
