import Fastify, { type FastifyInstance, type InjectOptions } from "fastify";
import { addRequestScope } from "@/server/hooks/request-scope";
import { answerHead, leaveBodyUnread } from "@/server/web";

export interface SentRequest {
    /** Sent as JSON, a string, a buffer or a stream as it is. */
    body?: unknown;
    headers?: Record<string, string>;
}

/** Sends a request to a route, like `send("GET", "/api/audit?page=2")`, and answers with a standard response. */
export type Send = (method: string, url: string, request?: SentRequest) => Promise<Response>;

/** The standard response of an answer Fastify gave without a network. */
export async function inject(app: FastifyInstance, method: string, url: string, { body, headers = {} }: SentRequest = {}): Promise<Response> {
    const raw = body === undefined || typeof body === "string" || body instanceof Uint8Array;
    const answer = await app.inject({
        method: method as InjectOptions["method"] & string,
        url,
        headers: { ...(raw ? {} : { "content-type": "application/json" }), ...headers },
        ...(body === undefined ? {} : { payload: (raw ? body : JSON.stringify(body)) as string | Buffer }),
    });
    const sent = new Headers();
    for (const [name, value] of Object.entries(answer.headers)) for (const one of [value].flat()) sent.append(name, String(one));
    return new Response([204, 304].includes(answer.statusCode) ? null : new Uint8Array(answer.rawPayload), { status: answer.statusCode, headers: sent });
}

/**
 * Some routes of `src/server/routes` on their own, without the hooks of the whole server. The
 * modules they use are mocked by the test, as for a function.
 */
export function serveRoutes(...routes: ((app: FastifyInstance) => void)[]): Send {
    let ready: Promise<FastifyInstance> | undefined;
    return async (method, url, request) => inject(await (ready ??= appWith(routes)), method, url, request);
}

async function appWith(routes: ((app: FastifyInstance) => void)[]): Promise<FastifyInstance> {
    const app = Fastify({ forceCloseConnections: true });
    addRequestScope(app);
    leaveBodyUnread(app);
    answerHead(app);
    for (const register of routes) register(app);
    await app.ready();
    return app;
}

/**
 * The same over a real connection, for a test that reads an answer bit by bit or breaks it off.
 * `inject` has an answer only once its last byte is there.
 */
export async function listenTo(...routes: ((app: FastifyInstance) => void)[]): Promise<{ address: string; stop: () => Promise<void> }> {
    const app = await appWith(routes);
    return { address: await app.listen({ host: "127.0.0.1", port: 0 }), stop: () => app.close() };
}

/**
 * One route as a function of a request and its params, for a test that calls many routes by name.
 * The address comes from the route, filled with the params, or from the request when there are none,
 * and the query from the request.
 */
export function routeHandler(routes: (app: FastifyInstance) => void, method: string, url: `/api/${string}`) {
    const send = serveRoutes(routes);
    return async (request?: Request, props?: { params: Promise<object> }): Promise<Response> => {
        const params = (await props?.params ?? {}) as Record<string, string>;
        const filled = !props && request && url.includes(":") ? new URL(request.url).pathname : url.replace(/:(\w+)/g, (_match, name: string) => encodeURIComponent(params[name]));
        const body = request?.body ? Buffer.from(await request.arrayBuffer()) : undefined;
        return send(method, filled + (request ? new URL(request.url).search : ""), { body, headers: Object.fromEntries(request?.headers ?? []) });
    };
}
