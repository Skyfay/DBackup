/**
 * How a route of the API is written. It says who gets in, what it takes and which sentence it
 * answers when it breaks, so the handler holds only the work. In this order the request is
 * answered 401 without a login, 403 without the right, 400 when it does not fit, and only then
 * reaches the handler.
 */

import type { FastifyContextConfig, FastifyInstance } from "fastify";
import { z } from "zod";

import { checkAnyPermissionWithContext, checkPermissionWithContext, getAuthContext, type AuthContext } from "@/lib/auth/access-control";
import type { Permission } from "@/lib/auth/permissions";
import { logger } from "@/lib/logging/logger";
import { AdapterError, NotFoundError, wrapError } from "@/lib/logging/errors";
import { backupPathIssue } from "@/lib/server/backup-path-schema";
import { keyRequiredResponse } from "@/lib/server/key-required-response";
import { serviceRefusal } from "@/lib/server/permission-refusal";
import { readQuery } from "@/lib/server/query";
import { requestHeaders } from "@/lib/server/request-headers";
import { unauthorized } from "@/lib/server/unauthorized";
import { webRequest } from "./web";

declare module "fastify" {
    /** What a route takes and who gets in, which the API reference tells, see `src/server/reference`. */
    interface FastifyContextConfig {
        query?: z.ZodObject;
        body?: z.ZodType;
        /** The right it needs, or a list of which any one is enough. */
        requires?: Permission | readonly Permission[];
        /** Whether everyone gets in, also without a login. */
        open?: boolean;
        sessionOnly?: boolean;
    }
}

/** What the API reference reads off a route. */
export type RouteFacts = Pick<FastifyContextConfig, "query" | "body" | "requires" | "open" | "sessionOnly">;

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
    /** The body the handler reads later with `readBody`, named here for the check of the API reference. */
    readsBody?: z.ZodType;
    /** Answered with 400 when the query or the body does not fit, instead of the usual sentence. A function for the body makes it from what is wrong. */
    invalid?: string | ((error: z.ZodError) => string | Response);
    /** Answered with 500 when the handler breaks. What broke goes to the log. */
    failure: string;
    /** Refuses an API key with 403, for a route only the pages of DBackup call. */
    sessionOnly?: true;
    /** Answered with 404 when a service finds no record, instead of its own sentence. A function makes it from what is missing. */
    gone?: string | ((error: NotFoundError) => string);
    /** For a route that asks a database server or a storage: answers its words, an `AdapterError`, instead of `failure`. */
    showsAdapterErrors?: true;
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

/** The sentence of the first thing wrong with a body, for a schema whose messages are written for the user. */
export const firstIssue = (error: z.ZodError): string => error.issues[0]?.message ?? INVALID;

/** The answer of every request that did not work: the sentence as `error` and as `message`, since clients read one or the other. */
const answerWith = (status: number, sentence: string): Response => Response.json({ success: false, error: sentence, message: sentence }, { status });

/** A refusal with a sentence of the route, like 404 for a record that is gone. */
export const refuse = (status: 400 | 403 | 404 | 409 | 410 | 413 | 500 | 502, sentence: string): Response => answerWith(status, sentence);

/** Who asks, as the audit entries of a service take them: the person and the API key of the request, null for a session. */
export const apiCaller = (ctx: Pick<AuthContext, "userId" | "authMethod" | "apiKeyId">): { id: string; apiKeyId: string | null } =>
    ({ id: ctx.userId, apiKeyId: ctx.authMethod === "apikey" ? ctx.apiKeyId ?? null : null });

/** The path of a backup at a destination in a request, whose message says what is wrong with it. */
export const BackupPathSchema = z.string("Name a file.").superRefine(backupPathIssue);

/** The JSON of a body, undefined for none and for text that is no JSON. */
async function jsonOf(request: Request): Promise<unknown> {
    try {
        return await request.json();
    } catch {
        return undefined;
    }
}

/**
 * The body of a request, or the 400 of one that does not fit. Only for a route that checks who may
 * do what to the record in its address before it looks at the body, any other gives `apiRoute` its `body`.
 */
export async function readBody<Body extends z.ZodType>(request: Request, schema: Body, invalid: NonNullable<Shape<string, string, z.ZodObject, Body>["invalid"]> = INVALID): Promise<{ body: z.output<Body>; refused?: undefined } | { body?: undefined; refused: Response }> {
    const parsed = schema.safeParse(await jsonOf(request));
    if (parsed.success) return { body: parsed.data };
    const answer = typeof invalid === "string" ? invalid : invalid(parsed.error);
    return { refused: typeof answer === "string" ? refuse(400, answer) : answer };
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
        config: { query: route.query, body: route.readsBody ?? route.body, requires: route.requires, open: route.open !== undefined, sessionOnly: route.sessionOnly },
        handler: async (sent): Promise<Response> => {
            const params = sent.params as ParamsOf<Url>;
            try {
                let ctx: AuthContext | null = null;
                if (route.open === undefined) {
                    ctx = await getAuthContext(await requestHeaders());
                    if (!ctx) return await unauthorized();
                    if (route.sessionOnly && ctx.authMethod !== "session") return refuse(403, "Only someone signed in to DBackup gets this, not an API key.");
                    if (typeof route.requires === "string") checkPermissionWithContext(ctx, route.requires);
                    else if (route.requires) checkAnyPermissionWithContext(ctx, route.requires);
                }

                const request = webRequest(sent);
                const query = route.query ? readQuery(route.query, new URL(request.url).searchParams) : undefined;
                if (query === null) return refuse(400, typeof route.invalid === "string" ? route.invalid : INVALID);
                const read = route.body && await readBody(request, route.body, route.invalid);
                if (read?.refused) return read.refused;

                return await handler({ ctx, params, query: query as z.output<Query>, body: read?.body as z.output<Body>, request });
            } catch (error: unknown) {
                if (route.gone && error instanceof NotFoundError) return refuse(404, typeof route.gone === "string" ? route.gone : route.gone(error));
                // A backup whose key is missing answers 422 on every route, and the page asks for the key.
                const refusal = keyRequiredResponse(error) ?? serviceRefusal(error);
                if (refusal) return refusal;
                // What the server or the adapter said is what the form shows, anything else stays in the log.
                if (route.showsAdapterErrors && error instanceof AdapterError) return answerWith(500, error.message);
                log.error(route.failure, { params }, wrapError(error));
                return answerWith(500, route.failure);
            }
        },
    });
}
