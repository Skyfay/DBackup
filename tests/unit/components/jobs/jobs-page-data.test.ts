// @vitest-environment node
/** What the Jobs page gets from the server, by what the viewer may do. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/access-control";

const mocks = vi.hoisted(() => ({
    options: vi.fn(async (type: string) => [{
        id: type, name: `The ${type}`, type, adapterId: type === "storage" ? "webdav" : "mysql",
        config: JSON.stringify({ host: `${type}.internal`, port: 1, url: `https://${type}.internal` }),
        metadata: null, lastStatus: "ONLINE", storageRole: "DESTINATION", supportsBrowse: false,
    }]),
}));

vi.mock("@/lib/auth/access-control", () => ({
    hasPermissionWithContext: (ctx: { permissions: string[] }, permission: string) => ctx.permissions.includes(permission),
}));
vi.mock("@/services/sharing/connection-options", () => ({ connectionOptions: mocks.options }));
vi.mock("@/server/actions/backup/encryption", () => ({ getEncryptionProfiles: async () => ({ success: false }) }));
vi.mock("@/services/user/preference-service", () => ({ getTablePreferences: async () => ({}), getViewMode: async () => null }));

const { jobsPage } = await import("@/server/pages/jobs");

const open = async (...permissions: string[]) =>
    (await jobsPage({ id: "u1", tenantId: "acme", allTenants: false, isPlatformAdmin: false, permissions } as unknown as Viewer)).props;

describe("the Jobs page", () => {
    beforeEach(() => mocks.options.mockClear());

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
