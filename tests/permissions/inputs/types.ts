/** Who a call is made as, for an input that belongs to its caller, like the token of a download. */
export interface Who {
    userId: string;
    tenantId: string;
    /** The API key of the request, none for a session. */
    apiKeyId?: string;
}

interface Shared {
    /** The tenant the session works in, Acme unless named. */
    worksIn?: string;
    /**
     * Why the call stops before the work begins even with every right, so the test never sees a
     * check that comes later. A call without it has to answer with success, try to write or try to
     * leave the machine.
     */
    stopsEarly?: string;
}

/** What a route is asked with. */
export interface RouteInput extends Shared {
    params?: Record<string, string | string[]>;
    query?: Record<string, string> | ((who: Who) => Record<string, string>);
    /** Sent as JSON, a form as it is. */
    body?: unknown;
}

/** What a Server Action is called with, built anew for each call. */
export interface ActionInput extends Shared {
    args: (who: Who) => unknown[];
}

export type Input = RouteInput | ActionInput;

/** The inputs of one area, by entry point and, for one with variants, by the name of the variant. */
export type Inputs = { readonly [entryPoint: string]: Input | { readonly [variant: string]: Input } };

export const isInput = (value: Input | { readonly [variant: string]: Input }): value is Input =>
    ["params", "query", "body", "args", "worksIn", "stopsEarly"].some((key) => key in value) || Object.keys(value).length === 0;
