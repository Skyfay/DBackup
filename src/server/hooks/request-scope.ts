import type { FastifyInstance, RouteHandlerMethod } from "fastify";

import { runWithRequestHeaders } from "@/lib/server/request-headers";
import { webHeaders } from "../web";

/**
 * Runs the handler of every route registered after this with the headers of its request, so
 * `requestHeaders()` answers, and with it the permissions and the tenant filter of every query. It
 * wraps the handler itself, since a context entered in a hook gets lost while Fastify reads a body.
 * The requests Next.js answers are left alone, it keeps the headers of its own.
 */
export function addRequestScope(app: FastifyInstance): void {
    app.addHook("onRoute", (route) => {
        const handler = route.handler;
        const scoped: RouteHandlerMethod = function (request, reply) {
            return runWithRequestHeaders(webHeaders(request.raw), () => handler.call(this, request, reply));
        };
        route.handler = scoped;
    });
}
