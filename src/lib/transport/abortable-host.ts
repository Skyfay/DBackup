import type { ExecOptions, ExecutionHost, SpawnOptions, StageInputOptions, TransferOptions } from "./types";

/** How long a process may take to end by itself after an abort before it is killed. */
export const FORCE_KILL_AFTER_MS = 5_000;

/**
 * Ends a process once the signal aborts: `terminate` right away, `force` when it still runs after
 * `FORCE_KILL_AFTER_MS`. Returns what the process calls when it ends, so nothing is sent after it.
 */
export function stopOnAbort(signal: AbortSignal | undefined, terminate: () => void, force: () => void): () => void {
    if (!signal) return () => {};

    let timer: NodeJS.Timeout | undefined;
    const onAbort = () => {
        terminate();
        timer = setTimeout(force, FORCE_KILL_AFTER_MS);
        timer.unref();
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });

    return () => {
        signal.removeEventListener("abort", onAbort);
        clearTimeout(timer);
    };
}

/**
 * The host with `signal` laid over every command it runs and every file it moves, so an
 * adapter needs no code of its own to be cancelled. A driver that talks to the server by itself
 * reads `host.signal`.
 *
 * What cleans up goes without the signal: `removeFile` and the temp files of the host, which have
 * to work after an abort as well.
 */
export function withHostSignal(host: ExecutionHost, signal: AbortSignal | undefined): ExecutionHost {
    if (!signal) return host;
    return new Proxy(host, {
        get(target, property) {
            switch (property) {
                case "signal":
                    return signal;
                case "exec":
                    return (argv: string[], options?: ExecOptions) => target.exec(argv, { ...options, signal });
                case "spawn":
                    return (argv: string[], options?: SpawnOptions) => target.spawn(argv, { ...options, signal });
                case "getFile":
                    return (hostPath: string, localPath: string, options?: TransferOptions) =>
                        target.getFile(hostPath, localPath, { ...options, signal });
                case "putFile":
                    return (localPath: string, hostPath: string, options?: TransferOptions) =>
                        target.putFile(localPath, hostPath, { ...options, signal });
                case "stageInput":
                    return <T>(localPath: string, options: StageInputOptions, fn: (hostPath: string) => Promise<T>) =>
                        target.stageInput(localPath, { ...options, signal }, fn);
                case "captureOutput":
                    return <T>(localPath: string, options: TransferOptions, fn: (hostPath: string) => Promise<T>) =>
                        target.captureOutput(localPath, { ...options, signal }, fn);
            }
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
}
