/**
 * A page of the dashboard in the browser: it shows what the server sends, follows an address the
 * server answers, and leads someone without a session or without the right away instead of failing.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { Component } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    replace: vi.fn(),
    search: "",
    view: { activeTenantId: "acme" as string | null, allTenants: false },
}));
vi.mock("@/client/navigation", () => {
    const router = { replace: mocks.replace };
    return { useRouter: () => router, usePathname: () => "/dashboard/vault", useSearchParams: () => new URLSearchParams(mocks.search) };
});
vi.mock("@/components/tenant/tenant-view", () => ({ useTenantView: () => mocks.view }));
vi.mock("@/components/tenant/tenant-pick", () => ({ PickTenantPage: ({ href }: { href: string }) => <p>Pick for {href}</p> }));

import { PAGE_KEY, SHELL_KEY } from "@/client/pages";
import { DashboardPage } from "@/components/layout/dashboard-page";

type Load = () => Promise<{ props: { name: string } }>;

class Caught extends Component<{ children: React.ReactNode }, { message?: string }> {
    state: { message?: string } = {};
    static getDerivedStateFromError = (error: Error) => ({ message: error.message });
    render() {
        return this.state.message ? <p>Failed: {this.state.message}</p> : this.props.children;
    }
}

const ask = vi.fn<(address: string) => Response>();
const answers = (data: unknown, status = 200) => ask.mockImplementation(() => Response.json(data, { status }));

function open(props: { query?: string; keeps?: string[] } = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <Caught>
                <DashboardPage<Load> name="vault" loading={<p>Loading</p>} {...props}>{({ name }) => <p>Hello {name}</p>}</DashboardPage>
            </Caught>
        </QueryClientProvider>,
    );
    return client;
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.search = "";
    mocks.view = { activeTenantId: "acme", allTenants: false };
    vi.stubGlobal("fetch", async (address: string) => ask(address));
});

describe("a page of the dashboard", () => {
    it("shows its shape while it loads, then what the server sends", async () => {
        answers({ success: true, data: { place: "acme", props: { name: "Anna" } } });
        open({ query: "from=sign-in" });
        expect(screen.getByText("Loading")).toBeInTheDocument();
        expect(await screen.findByText("Hello Anna")).toBeInTheDocument();
        expect(ask).toHaveBeenCalledWith("/api/app/pages/vault?from=sign-in");
    });

    it.each([
        ["a session that ended to the login page", { success: false }, 401, "/"],
        ["a missing right to the Overview", { success: false }, 403, "/dashboard"],
        ["the address the server names", { success: true, data: { place: "acme", goTo: "/dashboard/backups" } }, 200, "/dashboard/backups"],
    ])("leads %s", async (_what, body, status, to) => {
        answers(body, status);
        open();
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(to));
        expect(screen.getByText("Loading")).toBeInTheDocument();
    });

    it("asks for a tenant in All tenants and keeps only the parts of the address the page names", async () => {
        mocks.view = { activeTenantId: null, allTenants: true };
        mocks.search = "tab=groups&open=g1&page=3";
        answers({ success: true, data: { place: "*", pickTenant: true } });
        open({ keeps: ["tab", "open"] });
        expect(await screen.findByText("Pick for /dashboard/vault?tab=groups&open=g1")).toBeInTheDocument();
    });

    it("shows nothing of another tenant the session was switched to elsewhere, and reads the frame again", async () => {
        answers({ success: true, data: { place: "globex", props: { name: "Globex" } } });
        const client = open();
        const again = vi.spyOn(client, "invalidateQueries");
        await waitFor(() => expect(again).toHaveBeenCalledWith({ queryKey: SHELL_KEY }, { cancelRefetch: false }));
        expect(screen.queryByText("Hello Globex")).not.toBeInTheDocument();
    });

    it("gives the first failure to the error page", async () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        answers({ success: false, error: "The page could not be loaded" }, 500);
        open();
        expect(await screen.findByText("Failed: The page could not be loaded")).toBeInTheDocument();
    });

    it("keeps what it shows when a later read fails", async () => {
        answers({ success: true, data: { place: "acme", props: { name: "Anna" } } });
        const client = open();
        await screen.findByText("Hello Anna");
        answers({ success: false }, 500);
        await client.invalidateQueries({ queryKey: PAGE_KEY });
        expect(screen.getByText("Hello Anna")).toBeInTheDocument();
    });
});
