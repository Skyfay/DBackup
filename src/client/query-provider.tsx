"use client";

import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { onPagesChanged } from "./page-changes";
import { PAGE_KEY, SHELL_KEY } from "./pages";

/** A page reads its data when it opens and after a change, a list that follows runs asks on its own. */
export const createQueryClient = () => new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } },
});

/** Holds what the pages read, and reads it again after something changed it. */
export function QueryProvider({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const [client] = useState(createQueryClient);

    useEffect(() => {
        // A change often says so twice, the action and the component that called it, and reads once.
        let waiting: ReturnType<typeof setTimeout> | undefined;
        const stop = onPagesChanged(() => {
            waiting ??= setTimeout(() => {
                waiting = undefined;
                // What Next.js still renders on the server, like the name of the instance in the title.
                router.refresh();
                void client.invalidateQueries({ queryKey: SHELL_KEY });
                void client.invalidateQueries({ queryKey: PAGE_KEY });
            });
        });
        return () => {
            clearTimeout(waiting);
            stop();
        };
    }, [client, router]);

    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
