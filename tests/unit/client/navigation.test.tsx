/** How the pages move between addresses, over a router of their own with two small pages. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link } from "@/client/link";
import { parseQuery, queryOf, replaceAddress, usePathname, useRouter, useSearchParams, type Navigation } from "@/client/navigation";

let navigation: Navigation;
/** Hands the test what the page moves with. */
const handOut = (one: Navigation) => { navigation = one; };
function Page({ name }: { name: string }) {
    handOut(useRouter());
    return <p>{name} at {usePathname()} with {useSearchParams().toString() || "nothing"}</p>;
}

function open(address: string) {
    window.history.replaceState(null, "", address);
    const root = createRootRoute({ component: () => <><Link href="/two?from=link">To two</Link><Link href="https://docs.example/x" target="_blank">Docs</Link><Outlet /></> });
    const page = (path: string, name: string) => createRoute({ getParentRoute: () => root, path, component: () => <Page name={name} /> });
    const parent = createRoute({ getParentRoute: () => root, path: "/parent", component: Outlet });
    const start = createRoute({ getParentRoute: () => parent, path: "/", component: () => <Page name="Start" /> });
    const router = createRouter({ routeTree: root.addChildren([page("/one", "One"), page("/two", "Two"), parent.addChildren([start])]), parseSearch: parseQuery, stringifySearch: (search) => { const query = queryOf(search); return query ? `?${query}` : ""; } });
    return render(<RouterProvider router={router as never} />);
}

beforeEach(() => vi.stubGlobal("scrollTo", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("moving between the pages", () => {
    it("opens an address with its query, exactly as written", async () => {
        open("/one?path=a%20b&x=1%3B2");
        expect(await screen.findByText("One at /one with path=a+b&x=1%3B2")).toBeInTheDocument();
        expect(window.location.search).toBe("?path=a%20b&x=1%3B2");
        act(() => navigation.push("/two?id=7&id=8"));
        expect(await screen.findByText("Two at /two with id=7&id=8")).toBeInTheDocument();
        expect(window.location.search).toBe("?id=7&id=8");
    });

    it("counts a query alone for the open page", async () => {
        open("/one");
        await screen.findByText("One at /one with nothing");
        act(() => navigation.replace("?tab=runs"));
        expect(await screen.findByText("One at /one with tab=runs")).toBeInTheDocument();
    });

    it("follows an address changed without opening anything, and goes back from there", async () => {
        open("/one");
        await screen.findByText("One at /one with nothing");
        act(() => navigation.push("/two?open=c1"));
        await screen.findByText("Two at /two with open=c1");
        act(() => replaceAddress("/two"));
        expect(await screen.findByText("Two at /two with nothing")).toBeInTheDocument();
        act(() => navigation.back());
        expect(await screen.findByText("One at /one with nothing")).toBeInTheDocument();
    });

    it("names a page with pages below it like its link, without a slash at the end", async () => {
        open("/parent");
        expect(await screen.findByText("Start at /parent with nothing")).toBeInTheDocument();
    });

    it("never runs a script an address holds", async () => {
        open("/one");
        await screen.findByText("One at /one with nothing");
        act(() => navigation.push("javascript:alert(1)"));
        expect(window.location.pathname).toBe("/one");
    });

    it("follows a link within the pages and leaves one to another site to the browser", async () => {
        open("/one");
        fireEvent.click(await screen.findByRole("link", { name: "To two" }));
        expect(await screen.findByText("Two at /two with from=link")).toBeInTheDocument();
        const docs = screen.getByRole("link", { name: "Docs" });
        expect(docs).toHaveAttribute("href", "https://docs.example/x");
        expect(fireEvent.click(docs)).toBe(true);
    });
});
