import { AsyncLocalStorage } from "node:async_hooks";

import { processState } from "@/lib/core/process-state";

export interface ResponseCookie {
    name: string;
    value: string;
    path: string;
    /** In seconds. */
    maxAge: number;
    secure: boolean;
}

/** The cookies an action sets while it runs, sent with its answer. */
const collected = processState("server.responseCookies", () => new AsyncLocalStorage<string[]>());

/** Runs an action and answers its result with the `Set-Cookie` lines it asked for. */
export async function takeResponseCookies<T>(run: () => Promise<T>): Promise<{ result: T; cookies: string[] }> {
    const cookies: string[] = [];
    const result = await collected.run(cookies, run);
    return { result, cookies };
}

/** Sets a cookie with the answer of the action that runs, one no script reads and no other site sends along. */
export function setResponseCookie({ name, value, path, maxAge, secure }: ResponseCookie): void {
    const cookies = collected.getStore();
    if (!cookies) throw new Error("A cookie is set only by an action of a request");
    cookies.push(`${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
}
