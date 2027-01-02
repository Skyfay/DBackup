/**
 * Calls the actions of the server from the browser. Every file in `src/client/actions` is the
 * counterpart of one in `src/server/actions`, with the types of its functions and none of its code.
 */

import { pagesChanged } from "./page-changes";

/** What is left of a value once it went over the network as JSON: a date is its ISO text. */
export type Sent<T> =
    unknown extends T ? T
        : T extends Date ? string
            : T extends string | number | boolean | null | undefined ? T
                : T extends readonly unknown[] ? { [Index in keyof T]: Sent<T[Index]> }
                    : T extends object ? { [Key in keyof T]: Sent<T[Key]> }
                        : T;

/** An action as the browser calls it. */
export type Remote<Action> = Action extends (...args: infer Args) => Promise<infer Result> ? (...args: Args) => Promise<Sent<Result>> : never;

/** An action the server refused or that broke, with the sentence the server answered. */
export class RemoteActionError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
        this.name = "RemoteActionError";
    }
}

const FAILED = "Something went wrong. The log of DBackup has the details.";

async function callAction(address: string, args: unknown[]): Promise<unknown> {
    const response = await fetch(`/api/app/${address}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // By their place, so an argument left out stays left out instead of turning into null.
        body: JSON.stringify(Object.fromEntries(args.entries())),
    });
    const answer = await response.json().catch(() => null) as { result?: unknown; error?: string } | null;
    if (!response.ok || !answer) throw new RemoteActionError(answer?.error ?? FAILED, response.status);
    return answer.result;
}

const failed = (result: unknown) => typeof result === "object" && result !== null && (result as { success?: unknown }).success === false;

/**
 * The actions of one file of `src/server/actions`. `call` only calls one, `change` also has the
 * pages read their data again once it worked, for an action that changes what a page shows.
 */
export function remoteActions<Actions>(module: string) {
    const call = <Name extends keyof Actions & string>(name: Name) =>
        ((...args: unknown[]) => callAction(`${module}/${name}`, args)) as Remote<Actions[Name]>;
    const change = <Name extends keyof Actions & string>(name: Name) =>
        (async (...args: unknown[]) => {
            const result = await callAction(`${module}/${name}`, args);
            if (!failed(result)) pagesChanged();
            return result;
        }) as Remote<Actions[Name]>;
    return { call, change };
}
