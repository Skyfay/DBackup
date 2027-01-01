import { AsyncLocalStorage } from "node:async_hooks";
import { headers } from "next/headers";

import { processState } from "@/lib/core/process-state";

/** The headers of the request a route of `src/server` handles. Next.js keeps those of its own requests. */
const requests = processState("server.requestHeaders", () => new AsyncLocalStorage<Headers>());

/** Runs the handler of a request with its headers, see `src/server/hooks/request-scope.ts`. */
export function runWithRequestHeaders<T>(own: Headers, run: () => T): T {
    return requests.run(own, run);
}

/**
 * The headers of the request being handled. This is the one place outside `src/app` that asks the
 * framework for the request, so `src/lib` and `src/services` stay free of Next.js and a server that
 * replaces it only has to answer here. Outside a request, like in a scheduled task, it throws.
 */
export async function requestHeaders(): Promise<Headers> {
    return requests.getStore() ?? headers();
}
