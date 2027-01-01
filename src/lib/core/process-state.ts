/**
 * State the whole process shares. A build loads most modules three times: once for the start and the
 * API routes, once for the pages and once for the Server Actions, and a server beside Next.js loads
 * them once more. A Map in a module is then one Map per copy, so a run of the scheduler does not see
 * what a route noted. State made here lives on `globalThis` under its name, and every copy of a
 * module gets the same object.
 *
 * Keep data in it, like a Map or a counter in an object, never an instance with methods where that
 * can be helped: `pnpm dev` keeps the object through a hot reload, so a method would stay the old
 * one until the next start. A change of its shape needs a restart of `pnpm dev` for the same reason.
 *
 * A promise kept here can reject in one copy and be caught in another, see `kind` in
 * `src/lib/logging/errors.ts`. State that holds data of a tenant is keyed by it.
 *
 * @param name - Names the state in the process, `area.what`. Used once, a lint guard checks it
 * @param create - Makes it, run by the first copy that asks
 */
export function processState<T extends object>(name: string, create: () => T): T {
    const key = Symbol.for(`dbackup.state.${name}`);
    const holder = globalThis as unknown as Record<symbol, T | undefined>;
    return (holder[key] ??= create());
}
