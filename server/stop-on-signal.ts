/**
 * What the custom server does on SIGTERM and SIGINT. It stops taking connections, and leaves the
 * end of the process to the app, which waits for the running backups and restores first, see
 * src/lib/server/shutdown.ts. Only without the app, like while it still starts, it ends the
 * process itself.
 *
 * Compiled with custom-server.ts by tsconfig.server.json, so it imports nothing of the app.
 */

import type { Server } from "node:http";

/** Where the app keeps its state of the shutdown on globalThis. src/lib/server/shutdown.ts keeps the same name. */
export const SHUTDOWN_STATE_KEY = "dbackup.shutdown";

/** How long open requests may take while the app does not handle the shutdown. */
const CLOSE_TIMEOUT_MS = 10_000;

/** Whether the app ends the process, once its runs are done. */
function appEndsProcess(): boolean {
    const state = (globalThis as Record<symbol, unknown>)[Symbol.for(SHUTDOWN_STATE_KEY)] as { registered?: boolean } | undefined;
    return state?.registered === true;
}

export function stopOnSignal(server: Pick<Server, "close">): void {
    if (appEndsProcess()) {
        server.close();
        return;
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), CLOSE_TIMEOUT_MS);
}
