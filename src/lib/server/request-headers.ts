import { AsyncLocalStorage } from "node:async_hooks";

import { processState } from "@/lib/core/process-state";

/** The headers of the request a route of `src/server` handles. */
const requests = processState("server.requestHeaders", () => new AsyncLocalStorage<Headers>());

/** Runs the handler of a request with its headers, see `src/server/hooks/request-scope.ts`. */
export function runWithRequestHeaders<T>(own: Headers, run: () => T): T {
    return requests.run(own, run);
}

/**
 * The headers of the request being handled, so `src/lib` and `src/services` read them without
 * knowing the server. Outside a request, like in a scheduled task, it throws.
 */
export async function requestHeaders(): Promise<Headers> {
    const headers = requests.getStore();
    if (!headers) throw new Error("The headers of a request were asked for outside a request");
    return headers;
}
