/**
 * Holds a real answer of a route against what the API reference says about it. A field the
 * reference does not name counts as wrong, so nothing leaves DBackup that is not described.
 */

import { ROUTE_NOTES } from "@/server/reference";
import type { Answer, RouteNote } from "@/server/reference/describe";
import { ErrorAnswer } from "@/server/reference/schemas/common";

const ROUTES = Object.entries(ROUTE_NOTES)
    .map(([route, note]) => ({ route, note, pattern: new RegExp(`^${route.replace(/:\w+/g, "[^/]+")}$`) }))
    // `/jobs/list` before `/jobs/:id`, as the server picks them.
    .sort((a, b) => a.route.split(":").length - b.route.split(":").length);

/** The answers any described route may give without saying so. */
const ANYWHERE = [400, 401, 403, 500];

function describedFor(note: RouteNote, status: number): Answer | undefined {
    const answer = note.answers[status];
    return typeof answer === "object" ? answer : undefined;
}

/** What the answer has and the reference does not say, or the other way round. Empty for a route of the app alone. */
export async function answerProblems(method: string, url: string, answer: Response): Promise<string[]> {
    const asked = `${method} ${url.split("?")[0].replace(/^\/api/, "")}`;
    const found = ROUTES.find(({ pattern }) => pattern.test(asked));
    if (!found) return [];
    const { route, note } = found;
    const { status } = answer;
    if (!(status in note.answers) && !ANYWHERE.includes(status)) return [`${route} answers ${status}, which the reference does not describe`];
    const described = describedFor(note, status);
    const type = (answer.headers.get("content-type") ?? "").split(";")[0];
    if (described?.file && [described.file].flat().includes(type)) return [];
    if (type !== "application/json") return [`${route} answers ${status} with ${type || "nothing"}`];
    const schema = described?.schema ?? (status < 400 ? undefined : ErrorAnswer);
    if (!schema) return [`${route} answers ${status} with JSON the reference does not describe`];
    const parsed = schema.safeParse(await answer.clone().json());
    return parsed.success ? [] : parsed.error.issues.slice(0, 5).map((issue) => `${route} ${status}: ${issue.path.join(".") || "the answer"}: ${issue.message}`);
}
