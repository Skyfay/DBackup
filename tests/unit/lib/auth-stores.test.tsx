import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { DateDisplay } from "@/components/utils/date-display";
import { authClient } from "@/lib/auth/client";
import { settleAuthStores } from "@/lib/testing/auth-stores";

type Store = { active?: boolean; lc?: number };
const session = () => (authClient as unknown as { $store: { atoms: { session: Store } } }).$store.atoms.session;

afterEach(() => vi.unstubAllGlobals());

describe("the session store of better-auth at the end of a test file", () => {
    it("is taken off window at once, instead of a second later when jsdom may be gone", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => new Response("null", { status: 200, headers: { "Content-Type": "application/json" } })));
        const removed = vi.spyOn(window, "removeEventListener");

        const { unmount } = render(<DateDisplay date="2026-01-01T10:00:00Z" />);
        expect(screen.getByText(/2026/)).toBeInTheDocument();
        unmount();

        // Let go of, but still mounted: nanostores would clean it up only after its delay of one second.
        expect(session().active).toBe(true);
        expect(session().lc ?? 0).toBe(0);
        expect(removed).not.toHaveBeenCalledWith("storage", expect.any(Function));

        expect(await settleAuthStores()).toBeGreaterThanOrEqual(1);
        expect(session().active).toBe(false);
        expect(removed).toHaveBeenCalledWith("storage", expect.any(Function));
    });

    it("leaves nothing to do when no store is mounted", async () => {
        expect(await settleAuthStores()).toBe(0);
    });
});
