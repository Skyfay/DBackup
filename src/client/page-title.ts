import { useEffect } from "react";
import { documentTitle } from "@/lib/core/pages";
import { usePathname } from "./navigation";

/** Names the browser tab after the open page. The server does it for the page a document opens with. */
export function usePageTitle(instanceName?: string | null): string {
    const title = documentTitle(usePathname(), instanceName);
    useEffect(() => {
        document.title = title;
    }, [title]);
    return title;
}
