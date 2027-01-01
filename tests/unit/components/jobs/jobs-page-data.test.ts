// @vitest-environment node
/** What the Jobs page reads and hands to the browser, by what the viewer may do. */
import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    permissions: [] as string[],
    options: vi.fn(async (type: string) => [{
        id: type, name: `The ${type}`, type, adapterId: type === "storage" ? "webdav" : "mysql",
        config: JSON.stringify({ host: `${type}.internal`, port: 1, url: `https://${type}.internal` }),
        metadata: null, lastStatus: "ONLINE", storageRole: "DESTINATION", supportsBrowse: false,
    }]),
}));

vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/auth/access-control", () => ({
    getViewer: async () => ({ id: "u1", tenantId: "acme", allTenants: false, isPlatformAdmin: false, permissions: mocks.permissions }),
    hasPermissionWithContext: (ctx: { permissions: string[] }, permission: string) => ctx.permissions.includes(permission),
}));
vi.mock("@/services/sharing/connection-options", () => ({ connectionOptions: mocks.options }));
vi.mock("@/server/actions/backup/encryption", () => ({ getEncryptionProfiles: async () => ({ success: false }) }));
vi.mock("@/services/user/preference-service", () => ({ getTablePreferences: async () => ({}), getViewMode: async () => null }));
vi.mock("@/components/tenant/tenant-keyed", () => ({ TenantKeyed: () => null }));
vi.mock("@/app/dashboard/jobs/jobs-client", () => ({ JobsClient: () => null }));

const { default: JobsPage } = await import("@/app/dashboard/jobs/page");

/** The props the page gives the list, found in the tree it returns. */
function listProps(node: unknown): Record<string, unknown> | null {
    if (Array.isArray(node)) return node.map(listProps).find(Boolean) ?? null;
    if (!isValidElement<Record<string, unknown>>(node)) return null;
    return "sources" in node.props ? node.props : listProps(node.props.children);
}

async function open(...permissions: string[]) {
    mocks.permissions = permissions;
    return listProps(await JobsPage());
}

describe("the Jobs page", () => {
    beforeEach(() => mocks.options.mockClear());

    it("opens only with the right to read jobs, and reads nothing before", async () => {
        await expect(open("sources:view", "jobs:write")).rejects.toThrow("redirect /dashboard");
        expect(mocks.options).not.toHaveBeenCalled();
    });

    it("reads the connections of the job form only for someone who can open it", async () => {
        expect(await open("jobs:read", "sources:view", "destinations:read")).toMatchObject({ canManage: false, sources: [], destinations: [], notificationChannels: [] });
        expect(mocks.options).not.toHaveBeenCalled();
    });

    it("gives the form every connection by name, and its address by the right to read its type", async () => {
        expect(await open("jobs:read", "jobs:write", "destinations:read")).toMatchObject({
            canManage: true,
            sources: [{ name: "The database", address: null }],
            destinations: [{ name: "The storage", address: "https://storage.internal" }],
            notificationChannels: [{ name: "The notification", address: null }],
        });
    });
});
