import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ search: "", several: true, rights: [] as string[], replace: vi.fn() }));
vi.mock("@/client/navigation", () => {
    const router = { replace: mocks.replace };
    return { useRouter: () => router, usePathname: () => "/dashboard/users", useSearchParams: () => new URLSearchParams(mocks.search) };
});
vi.mock("@/client/pages", () => ({ usePage: () => ({ pickTenant: true }) }));
vi.mock("@/components/tenant/tenant-view", () => ({ useSeveralTenants: () => mocks.several }));
vi.mock("@/components/permissions/permissions-context", () => ({ useCan: (right: string) => mocks.rights.includes(right) }));
vi.mock("@/components/tenant/tenant-pick", () => ({ PickTenantPage: ({ href }: { href: string }) => <p>{href}</p> }));
vi.mock("@/components/dashboard/users/users-client", () => ({ UsersClient: () => null }));

import { UsersPage } from "@/components/pages/users-page";

const PROVIDERS = "/dashboard/platform/users?tab=providers";

beforeEach(() => {
    mocks.replace.mockClear();
    mocks.several = true;
    mocks.rights = [];
});

describe("Users & Groups opened in All tenants", () => {
    it.each([
        ["tab=apikeys", "/dashboard/users?tab=apikeys"],
        ["tab=groups&open=g1", "/dashboard/users?tab=groups&open=g1"],
        ["", "/dashboard/users"],
    ])("opens the tab and the record of its address in the tenant picked, with %s", (search, href) => {
        mocks.search = search;
        render(<UsersPage />);
        expect(screen.getByText(href)).toBeInTheDocument();
    });
});

describe("an old link to the sign-in providers", () => {
    beforeEach(() => {
        mocks.search = "tab=sso";
    });

    it("leads to the platform with more than one tenant, for whoever may see them", async () => {
        mocks.rights = ["settings:read"];
        render(<UsersPage />);
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(PROVIDERS));
    });

    it("stays without the right, and with one tenant", () => {
        render(<UsersPage />);
        mocks.rights = ["settings:read"];
        mocks.several = false;
        render(<UsersPage />);
        expect(mocks.replace).not.toHaveBeenCalled();
    });
});
