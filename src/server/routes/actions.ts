import type { FastifyInstance } from "fastify";

import { AuthenticationError, wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";
import { serviceRefusal } from "@/lib/server/permission-refusal";
import { takeResponseCookies } from "@/lib/server/response-cookies";
import { unauthorized } from "@/lib/server/unauthorized";
import { ACTION_MODULES } from "../actions";
import { refuse } from "../api-route";
import { webRequest } from "../web";

const log = logger.child({ route: "actions" });

const FAILED = "Something went wrong. The log of DBackup has the details.";
const INVALID = "The request is not valid";

/** In characters. What is larger goes through a route of its own, like a picture. */
const LARGEST_BODY = 1024 * 1024;

/** More than any action takes. */
const MOST_ARGUMENTS = 10;

type Action = (...args: unknown[]) => Promise<unknown>;

/** The arguments of a call, sent by their place, null for a text that holds none. */
function argumentsOf(text: string): unknown[] | null {
    let body: unknown;
    try { body = JSON.parse(text); } catch { return null; }
    if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
    const args: unknown[] = [];
    for (const [place, value] of Object.entries(body)) {
        const index = Number(place);
        if (!/^\d$/.test(place) || index >= MOST_ARGUMENTS) return null;
        args[index] = value;
    }
    // A place left out is undefined and not a hole.
    return Array.from(args);
}

/**
 * The actions of the pages, each at `POST /api/app/<file>/<name>`. They are no part of the public
 * API and change with the pages. An action checks who calls it and what it gets itself, as its
 * arguments come from the browser, and answers a refusal in its result or by throwing it.
 */
export function actionRoutes(app: FastifyInstance): void {
    for (const [module, actions] of Object.entries(ACTION_MODULES)) {
        for (const [name, action] of Object.entries(actions as Record<string, unknown>)) {
            if (typeof action !== "function") continue;
            app.post(`/api/app/${module}/${name}`, async (sent): Promise<Response> => {
                const text = await webRequest(sent).text();
                if (text.length > LARGEST_BODY) return refuse(413, "This is too large to send");
                const args = argumentsOf(text);
                if (!args) return refuse(400, INVALID);
                try {
                    const { result, cookies } = await takeResponseCookies(() => (action as Action)(...args));
                    const answer = Response.json({ success: true, result });
                    for (const cookie of cookies) answer.headers.append("Set-Cookie", cookie);
                    return answer;
                } catch (error: unknown) {
                    if (error instanceof AuthenticationError) return await unauthorized();
                    const refusal = serviceRefusal(error);
                    if (refusal) return refusal;
                    log.error("An action failed", { action: `${module}/${name}` }, wrapError(error));
                    return refuse(500, FAILED);
                }
            });
        }
    }
}
