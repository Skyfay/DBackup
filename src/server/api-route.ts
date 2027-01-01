/**
 * How a route of the API is written. It says who gets in, what it takes and which sentence it
 * answers when it breaks, so the handler holds only the work. In this order the request is
 * answered 401 without a login, 403 without the right, 400 when it does not fit, and only then
 * reaches the handler.
 */

import type { FastifyInstance } from "fastify";
import type { z } from "zod";

import { checkAnyPermissionWithContext, checkPermissionWithContext, getAuthContext, type AuthContext } from "@/lib/auth/access-control";
import type { Permission } from "@/lib/auth/permissions";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { permissionRefusal, serviceRefusal } from "@/lib/server/permission-refusal";
import { readQuery } from "@/lib/server/query";
import { requestHeaders } from "@/lib/server/request-headers";
import { unauthorized } from "@/lib/server/unauthorized";
import { webRequest } from "./web";

/** The names after a colon in an address, like `id` in `/api/jobs/:id`. */
type ParamsOf<Url extends string> =
    Url extends `${string}:${infer Name}/${infer Rest}` ? { [Key in Name]: string } & ParamsOf<Rest>
        : Url extends `${string}:${infer Name}` ? { [Key in Name]: string }
            : unknown;

/** What the handler gets. */
interface Call<Params, Query, Body, Context> {
    /** Who asks, and what they may. */
    ctx: Context;
    params: Params;
    query: Query;
    body: Body;
    /** The request itself. Its body is read already when the route has a `body`. */
    request: Request;
}

interface Shape<Method extends string, Url extends string, Query extends z.ZodObject, Body extends z.ZodType> {
    method: Method;
    url: Url;
    /** The query it takes, a name that may repeat as a list. */
    query?: Query;
    /** The JSON body it takes. A route that reads something else takes it from `request`. */
    body?: Body;
    /** Answered with 400 when the query or the body does not fit, instead of the usual sentence. */
    invalid?: string;
    /** Answered with 500 when the handler breaks. What broke goes to the log. */
    failure: string;
}

type Handler<Url extends string, Query extends z.ZodObject, Body extends z.ZodType, Context> =
    (call: Call<ParamsOf<Url>, z.output<Query>, z.output<Body>, Context>) => Promise<Response>;

/** Who gets in, which every route has to say. */
type Access<Url extends string, Query extends z.ZodObject, Body extends z.ZodType> =
    /** The right it needs, or a list of which any one is enough. */
    | { requires: Permission | readonly Permission[]; signedIn?: undefined; open?: undefined; handler: Handler<Url, Query, Body, AuthContext> }
    /** Everyone with a login, with why no right is asked for or which ones the handler checks itself. */
    | { signedIn: string; requires?: undefined; open?: undefined; handler: Handler<Url, Query, Body, AuthContext> }
    /** Everyone, with why that is fine. */
    | { open: string; requires?: undefined; signedIn?: undefined; handler: Handler<Url, Query, Body, null> };

const INVALID = "The request is not valid";

/** A refusal with a sentence of the route, like 404 for a record that is gone. */
export const refuse = (status: 400 | 403 | 404 | 409 | 413, error: string): Response => Response.json({ success: false, error }, { status });

/** The JSON of a body, undefined for none and for text that is no JSON. */
async function jsonOf(request: Request): Promise<unknown> {
    try {
        return await request.json();
    } catch {
        return undefined;
    }
}

/** Registers a route on a scope with `addRequestScope` and `leaveBodyUnread`. */
export function apiRoute<Method extends "GET" | "POST" | "PUT" | "PATCH" | "DELETE", Url extends `/api/${string}`, Query extends z.ZodObject = z.ZodObject, Body extends z.ZodType = z.ZodType>(
    app: FastifyInstance,
    route: Shape<Method, Url, Query, Body> & Access<Url, Query, Body>,
): void {
    const log = logger.child({ route: `${route.method} ${route.url}` });
    // Each kind of access has the handler for its context, which the type of a route holds together.
    const handler = route.handler as Handler<Url, Query, Body, AuthContext | null>;

    app.route({
        method: route.method,
        url: route.url,
        handler: async (sent): Promise<Response> => {
            const params = sent.params as ParamsOf<Url>;
            try {
                let ctx: AuthContext | null = null;
                if (route.open === undefined) {
                    ctx = await getAuthContext(await requestHeaders());
                    if (!ctx) return await unauthorized();
                    if (typeof route.requires === "string") checkPermissionWithContext(ctx, route.requires);
                    else if (route.requires) checkAnyPermissionWithContext(ctx, route.requires);
                }

                const request = webRequest(sent);
                const query = route.query ? readQuery(route.query, new URL(request.url).searchParams) : undefined;
                if (query === null) return refuse(400, route.invalid ?? INVALID);
                const body = route.body?.safeParse(await jsonOf(request));
                if (body && !body.success) return refuse(400, route.invalid ?? INVALID);

                return await handler({ ctx, params, query: query as z.output<Query>, body: body?.data as z.output<Body>, request });
            } catch (error: unknown) {
                const refusal = permissionRefusal(error) ?? serviceRefusal(error);
                if (refusal) return refusal;
                log.error(route.failure, { params }, wrapError(error));
                return Response.json({ success: false, error: route.failure }, { status: 500 });
            }
        },
    });
}
