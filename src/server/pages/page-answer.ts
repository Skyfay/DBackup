import { getViewer, type Viewer } from "@/lib/auth/access-control";
import { unauthorized } from "@/lib/server/unauthorized";
import { ALL_TENANTS } from "@/lib/tenant/home";

/**
 * What a page gets: what it shows, the address to open instead, or that it belongs to one tenant,
 * which All tenants asks for first. Everything in `props` reaches the browser, shown or not.
 */
export type PageAnswer<Props> =
    | { props: Props; goTo?: undefined; pickTenant?: undefined }
    | { goTo: string; props?: undefined; pickTenant?: undefined }
    | { pickTenant: true; props?: undefined; goTo?: undefined };

/** How the browser names where the viewer works: a tenant, `ALL_TENANTS`, or null for none. */
export const placeOf = (viewer: Pick<Viewer, "tenantId" | "allTenants">): string | null => (viewer.allTenants ? ALL_TENANTS : viewer.tenantId);

/**
 * The handler of a route that answers a page. `load` gets the person who asks, after the route
 * checked the right. Someone who works in no tenant is led to the Overview, which tells them why,
 * since every query of a tenant would refuse them. A page that opens for them too says
 * `withoutTenant`.
 */
export function pageHandler<Query, Props>(load: (viewer: Viewer, query: Query) => Promise<PageAnswer<Props>>, options: { withoutTenant?: true } = {}) {
    return async ({ query }: { query: Query }): Promise<Response> => {
        const viewer = await getViewer();
        if (!viewer) return await unauthorized();
        const place = placeOf(viewer);
        const answer = place === null && !options.withoutTenant ? { goTo: "/dashboard" } : await load(viewer, query);
        // The place is that of the session now, which another tab may have switched since the page opened.
        return Response.json({ success: true, data: { place, ...answer } });
    };
}
