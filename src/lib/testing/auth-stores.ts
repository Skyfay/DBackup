/**
 * The stores of the better-auth client a test file used, emptied before its jsdom goes away.
 *
 * A component that reads the session, like `DateDisplay` through `useSession()`, mounts the session
 * store of the client, and the store keeps a `storage` listener on `window`. nanostores takes it off
 * one second after the last component let go of the store. A test file that ends sooner leaves that
 * timer behind, and when its process lives on for that second, as it does while CI writes the
 * coverage, the timer fires after Vitest took jsdom away and `window.removeEventListener` is gone.
 * Vitest then fails the whole run on an unhandled error, although every test passed.
 *
 * In development and test builds nanostores gives each store its cleanup under a symbol `clean`,
 * which its own `cleanStores()` calls. Calling it here runs the cleanup at once, while `window` is
 * still there, and leaves the late timer nothing to do.
 */

type Store = Record<symbol, unknown> & { active?: boolean; lc?: number };

/** Set by better-auth on the first store that listens to other tabs, so no client means no work. */
const BROADCAST_CHANNEL = Symbol.for("better-auth:broadcast-channel");

function cleanupOf(store: Store): (() => void) | null {
    const symbol = Object.getOwnPropertySymbols(store).find((candidate) => candidate.description === "clean");
    const cleanup = symbol ? store[symbol] : null;
    return typeof cleanup === "function" ? (cleanup as () => void) : null;
}

/**
 * The stores a component mounts by reading the session. The client hands its stores out through a
 * proxy that lists no keys, so they are asked for by name.
 */
const SESSION_STORES = ["session", "$sessionSignal"];

/** The stores of the real client, none when this file never loaded it or replaced it with a mock. */
async function clientStores(): Promise<Store[]> {
    if (!(globalThis as Record<symbol, unknown>)[BROADCAST_CHANNEL]) return [];
    const client = await import("@/lib/auth/client").catch(() => null);
    const atoms = (client?.authClient as { $store?: { atoms?: Record<string, Store | undefined> } } | undefined)?.$store?.atoms;
    if (!atoms) return [];
    return SESSION_STORES.map((name) => atoms[name]).filter((store): store is Store => !!store && typeof store === "object");
}

/** Runs the cleanup of every mounted store of the auth client now. Answers how many it cleaned. */
export async function settleAuthStores(): Promise<number> {
    let cleaned = 0;
    for (const store of await clientStores()) {
        if (!store.active) continue;
        const cleanup = cleanupOf(store);
        if (!cleanup) continue;
        cleanup();
        cleaned++;
    }
    return cleaned;
}
