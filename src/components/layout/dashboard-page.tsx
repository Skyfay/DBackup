"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { usePage, type PageProps } from "@/client/pages";
import { PickTenantPage } from "@/components/tenant/tenant-pick";

interface DashboardPageProps<Load extends (...args: never[]) => Promise<unknown>> {
    /** Its address under `/api/app/pages`. */
    name: string;
    /** What the page asks the server with, without the question mark. Another query reads the page anew. */
    query?: string;
    /** The parts of the address that stay when All tenants asks for the tenant of the page, like the tab. */
    keeps?: readonly string[];
    /** The shape of the page while it loads. */
    loading: React.ReactNode;
    children: (props: PageProps<Load>) => React.ReactNode;
}

/**
 * A page of the dashboard with what the server sends for it. In All tenants a page of one tenant
 * asks for the tenant first. What fails goes to the error page around it.
 */
export function DashboardPage<Load extends (...args: never[]) => Promise<unknown>>({ name, query, keeps = [], loading, children }: DashboardPageProps<Load>) {
    const { props, pickTenant } = usePage<Load>(name, query);
    const pathname = usePathname();
    const searchParams = useSearchParams();

    if (pickTenant) {
        const kept = new URLSearchParams(keeps.flatMap((key) => (searchParams.get(key) ? [[key, searchParams.get(key)!]] : []))).toString();
        return <PickTenantPage href={kept ? `${pathname}?${kept}` : pathname} />;
    }
    return props === undefined ? loading : children(props);
}
