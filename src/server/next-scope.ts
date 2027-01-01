import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance } from "fastify";

import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { leaveBodyUnread } from "./web";

const log = logger.child({ module: "Server" });

/** The request handler of Next.js. */
export type NextHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

/**
 * The routes under the path of better-auth that still live in Next.js. The wildcard of
 * `routes/auth.ts` would take them, so they are named here until they move. A test compares them
 * with `src/app/api`.
 */
export const NEXT_ROUTES_UNDER_AUTH = ["/api/auth/error/error", "/api/auth/sso-link-callback"];

/**
 * Hands every request no route of this server takes to Next.js: the pages, the Server Actions and
 * the API routes that did not move yet. Next.js reads the body itself, so nothing here parses it.
 */
export function registerNext(app: FastifyInstance, next: NextHandler): void {
    app.register(async (scope) => {
        leaveBodyUnread(scope);
        for (const url of [...NEXT_ROUTES_UNDER_AUTH, "/*"]) {
            scope.all(url, async (request, reply) => {
                reply.hijack();
                try {
                    await next(request.raw, reply.raw);
                } catch (error) {
                    log.error("Request failed in Next.js", {}, wrapError(error));
                    if (reply.raw.headersSent) {
                        reply.raw.destroy();
                        return;
                    }
                    reply.raw.statusCode = 500;
                    reply.raw.end("Internal Server Error");
                }
            });
        }
    });
}
