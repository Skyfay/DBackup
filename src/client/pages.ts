import { useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenantView } from "@/components/tenant/tenant-view";
import { loginHref } from "@/lib/auth/sign-in-target";
import { DOCUMENT_ANSWER_ID, type DocumentAnswer } from "@/lib/core/document-answer";
import { ALL_TENANTS } from "@/lib/tenant/home";
import { useRouter } from "./navigation";
import { RemoteActionError, type Sent } from "./remote-actions";

export type { Sent };

/** The queries of the frame and of the open page, which a change reads again. */
export const SHELL_KEY = ["shell"];
export const PAGE_KEY = ["page"];

type Loader = (...args: never[]) => Promise<unknown>;

/** What the server sends to a page, from the function in `src/server/pages` that loads it. */
export type PageProps<Load extends Loader> = Sent<Extract<Awaited<ReturnType<Load>>, { props: unknown }>["props"]>;

interface PageData<Props> {
    /** Where the session works: a tenant, `ALL_TENANTS`, or null for none. */
    place?: string | null;
    props?: Props;
    goTo?: string;
    pickTenant?: true;
}

/**
 * Asks for a page. A login that ended leads to the login page, which leads back to the open one, a
 * missing right to the Overview.
 */
export async function readPage<Props>(name: string, query = ""): Promise<PageData<Props>> {
    const response = await fetch(`/api/app/pages/${name}${query && `?${query}`}`);
    if (response.status === 401) return { goTo: loginHref(`${window.location.pathname}${window.location.search}`) };
    if (response.status === 403) return { goTo: "/dashboard" };
    const answer = await response.json().catch(() => null) as { data?: PageData<Props>; error?: string } | null;
    if (!response.ok || !answer?.data) throw new RemoteActionError(answer?.error ?? "The page could not be loaded", response.status);
    return answer.data;
}

let documentRead = false;

/**
 * What the page a document opens with shows, or its frame. The server wrote it into the document,
 * so nothing is asked for the first time. Every later read asks.
 */
export async function readFirst<Props>(name: string, query: string): Promise<PageData<Props>> {
    const text = documentRead ? null : document.getElementById(DOCUMENT_ANSWER_ID)?.textContent;
    documentRead = true;
    const sent = text ? (JSON.parse(text) as DocumentAnswer) : null;
    return sent?.name === name ? (sent.answer as PageData<Props>) : readPage<Props>(name, query);
}

/**
 * Reads the open page again on a clock, like while a run goes on. An answer slower than the clock
 * is waited for, never asked for anew.
 */
export function useReadPageAgain(): () => void {
    const queryClient = useQueryClient();
    return useCallback(() => void queryClient.invalidateQueries({ queryKey: PAGE_KEY }, { cancelRefetch: false }), [queryClient]);
}

/**
 * What a page shows, undefined while it loads or leads somewhere else. It is read anew each time
 * the page opens, and for each tenant on its own, so nothing of one tenant shows in another.
 */
export function usePage<Load extends Loader>(name: string, query = ""): { props?: PageProps<Load>; pickTenant?: true } {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { activeTenantId, allTenants } = useTenantView();
    const place = allTenants ? ALL_TENANTS : activeTenantId;
    const { data } = useQuery({
        queryKey: [...PAGE_KEY, place, name, query],
        queryFn: () => readPage<PageProps<Load>>(name, query),
        gcTime: 0,
        // A page that shows something keeps it when a later read fails.
        throwOnError: (_error, { state }) => state.data === undefined,
    });

    // Another tab switched the tenant, and this one has not heard of it yet.
    const elsewhere = data?.place !== undefined && data.place !== place;
    useEffect(() => {
        if (elsewhere) void queryClient.invalidateQueries({ queryKey: SHELL_KEY }, { cancelRefetch: false });
    }, [elsewhere, queryClient]);

    const goTo = data?.goTo;
    useEffect(() => {
        if (goTo) router.replace(goTo);
    }, [goTo, router]);

    return elsewhere || goTo ? {} : { props: data?.props, pickTenant: data?.pickTenant };
}

/**
 * What a page outside the dashboard shows, which came with the document and is read again after a
 * change, like a sign-out on the page of an invitation.
 */
export function useOpenPage<Load extends Loader>(name: string, query: string, initial: PageProps<Load>): PageProps<Load> {
    const router = useRouter();
    const { data } = useQuery({
        queryKey: [...PAGE_KEY, name, query],
        queryFn: () => readPage<PageProps<Load>>(name, query),
        initialData: { props: initial },
        gcTime: 0,
    });
    const goTo = data.goTo;
    useEffect(() => {
        if (goTo) router.replace(goTo);
    }, [goTo, router]);
    return data.props ?? initial;
}
