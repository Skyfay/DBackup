/**
 * How a component moves between the pages and reads the address. Everything goes by the address as
 * text, like `/dashboard/jobs?open=1`, over the router of `router.tsx`.
 */

import { useEffect, useMemo } from "react";
import { useMatches, useRouter as useAppRouter, type AnyRouter } from "@tanstack/react-router";

interface MoveOptions {
    /** False keeps the page where it is scrolled to, like for a tab or a filter in the address. */
    scroll?: boolean;
}

export interface Navigation {
    /** Opens an address. A query alone counts for the open page. */
    push: (href: string, options?: MoveOptions) => void;
    /** Opens an address in place of the one in the history of the browser. */
    replace: (href: string, options?: MoveOptions) => void;
    back: () => void;
}

/** Set while the address changes to one that starts at its top. */
let startsAtTop = false;

function move(router: AnyRouter | undefined, how: "push" | "replace", href: string, options: MoveOptions = {}): void {
    const target = new URL(href, window.location.href);
    if (!/^https?:$/.test(target.protocol)) return;
    if (!router || target.origin !== window.location.origin) {
        window.location.assign(target);
        return;
    }
    startsAtTop = options.scroll !== false;
    router.history[how](`${target.pathname}${target.search}${target.hash}`);
}

export function useRouter(): Navigation {
    const router = useAppRouter({ warn: false }) as AnyRouter | undefined;
    return useMemo(() => ({
        push: (href, options) => move(router, "push", href, options),
        replace: (href, options) => move(router, "replace", href, options),
        back: () => window.history.back(),
    }), [router]);
}

/**
 * The path and the query of the page that shows. While the next page still loads they are those of
 * the page before, so it never reads what belongs to the next one.
 */
export function usePathname(): string {
    // The router ends the address of a page with pages below it, like the Overview, in a slash.
    return useMatches({ select: (matches) => matches.at(-1)?.pathname.replace(/(?<=.)\/$/, "") ?? "/" });
}

export function useSearchParams(): URLSearchParams {
    const query = useMatches({ select: (matches) => queryOf(matches.at(-1)?.search) });
    return useMemo(() => new URLSearchParams(query), [query]);
}

/** The router hands the query around as an object. It holds the text as it is, so nothing rewrites the address. */
export const parseQuery = (search: string): { query?: string } => (search.length > 1 ? { query: search.replace(/^\?/, "") } : {});
export const queryOf = (search: unknown): string => (search as { query?: string } | undefined)?.query ?? "";

/** Changes the address without opening anything, like taking off a parameter that did its work. */
export function replaceAddress(href: string): void {
    // Keeps the state, in which the router counts the entries of the history.
    window.history.replaceState(window.history.state, "", href);
}

/** Shows a page from its top once another one opened in the area that scrolls. */
export function usePageScroll(area: React.RefObject<HTMLElement | null>): void {
    const router = useAppRouter({ warn: false }) as AnyRouter | undefined;
    useEffect(() => router?.subscribe("onRendered", ({ pathChanged, hrefChanged }) => {
        if (pathChanged || (hrefChanged && startsAtTop)) area.current?.scrollTo({ top: 0 });
        startsAtTop = false;
    }), [router, area]);
}
