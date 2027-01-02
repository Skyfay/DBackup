// @vitest-environment node
/**
 * What a page of the dashboard gets from the server: where the session works, and an address
 * instead of data for someone who works in no tenant, like after an upgrade that took the group of
 * an account away. They land on the Overview, which says why.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ viewer: null as null | { tenantId: string | null; allTenants: boolean } }));

vi.mock("@/lib/auth/access-control", () => ({ getViewer: async () => mocks.viewer }));
vi.mock("@/lib/server/unauthorized", () => ({ unauthorized: async () => Response.json({ success: false }, { status: 401 }) }));

import { pageHandler } from "@/server/pages/page-answer";

const load = vi.fn(async () => ({ props: { rows: 3 } }));
const answer = async (options?: { withoutTenant?: true }) => await (await pageHandler(load, options)({ query: undefined })).json();

describe("the answer to a page", () => {
    beforeEach(() => load.mockClear());

    it("sends an account in no tenant to the Overview, without reading anything", async () => {
        mocks.viewer = { tenantId: null, allTenants: false };
        expect(await answer()).toEqual({ success: true, data: { place: null, goTo: "/dashboard" } });
        expect(load).not.toHaveBeenCalled();
    });

    it("opens a page that is fine without a tenant", async () => {
        mocks.viewer = { tenantId: null, allTenants: false };
        expect(await answer({ withoutTenant: true })).toEqual({ success: true, data: { place: null, props: { rows: 3 } } });
    });

    it("says in which tenant the session works, and All tenants by its own name", async () => {
        mocks.viewer = { tenantId: "acme", allTenants: false };
        expect(await answer()).toMatchObject({ data: { place: "acme", props: { rows: 3 } } });
        mocks.viewer = { tenantId: null, allTenants: true };
        expect(await answer()).toMatchObject({ data: { place: "*", props: { rows: 3 } } });
    });

    it("refuses a session that ended meanwhile", async () => {
        mocks.viewer = null;
        expect((await pageHandler(load)({ query: undefined })).status).toBe(401);
        expect(load).not.toHaveBeenCalled();
    });
});
