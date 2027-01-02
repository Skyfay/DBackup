import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: () => mocks.session() } } }));
vi.mock("@/services/auth/login-page-service", () => ({ getLoginPageModel: async () => ({ firstStart: false }) }));

const { loginPage } = await import("@/server/pages/login");

describe("the login page with a page to go back to", () => {
    beforeEach(() => {
        mocks.session.mockReset();
    });

    it("hands the form the page of this site it names", async () => {
        mocks.session.mockResolvedValue(null);
        expect(await loginPage({ next: "/invite?token=abc" })).toEqual({ props: { model: { firstStart: false }, next: "/invite?token=abc" } });
    });

    it("hands the form nothing for a page of another site, which signs in to the Overview", async () => {
        mocks.session.mockResolvedValue(null);

        expect(await loginPage({ next: "//evil.example" })).toMatchObject({ props: { next: null } });
        expect(await loginPage({ next: ["/invite?token=a", "/invite?token=b"] })).toMatchObject({ props: { next: null } });
    });

    it("sends someone signed in already straight to the page", async () => {
        mocks.session.mockResolvedValue({ user: { id: "u1" } });

        expect(await loginPage({ next: "/invite?token=abc" })).toEqual({ goTo: "/invite?token=abc" });
        expect(await loginPage({ next: "https://evil.example" })).toEqual({ goTo: "/dashboard" });
    });

    it("shows when the check of the session fails", async () => {
        mocks.session.mockRejectedValue(new Error("no database"));
        expect(await loginPage({})).toMatchObject({ props: { next: null } });
    });
});
