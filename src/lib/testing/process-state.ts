/**
 * Forgets what `processState` keeps, as a start of the process does. `vi.resetModules` alone loads a
 * second copy of a module, which finds the state of the first. Call it before the import.
 */
export function forgetProcessState(): void {
    const holder = globalThis as unknown as Record<symbol, unknown>;
    for (const key of Object.getOwnPropertySymbols(holder)) {
        if (key.description?.startsWith("dbackup.state.")) delete holder[key];
    }
}
