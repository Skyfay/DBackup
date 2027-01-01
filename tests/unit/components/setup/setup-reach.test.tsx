/**
 * The Quick Setup needs a database, so a tenant that has none and may add none is never sent there
 * after signing in and is led away from its address, instead of a wizard it can never finish.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import "@/lib/testing/prisma-mock";

const SETUP_RIGHTS = [PERMISSIONS.SOURCES.WRITE, PERMISSIONS.DESTINATIONS.WRITE, PERMISSIONS.JOBS.WRITE];

const mocks = vi.hoisted(() => ({ reach: { jobs: true, databases: true } }));

vi.mock("@/services/dashboard/start-page", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/services/dashboard/start-page")>()),
    ownBackupReach: async () => mocks.reach,
    hasNothingToBackUp: async () => true,
}));
vi.mock("@/services/backup/encryption-service", () => ({ getEncryptionProfiles: async () => [] }));
vi.mock("@/services/dashboard/overview-service", () => ({ getDashboardOverview: vi.fn() }));
vi.mock("@/server/actions/tenant/tenant", () => ({ getTenantSummaries: vi.fn() }));
vi.mock("@/services/tenant/shared-databases", () => ({ listSharedDatabases: vi.fn(async () => []) }));

const { setupPage } = await import("@/server/pages/setup");
const { overviewPage } = await import("@/server/pages/overview");

const viewer = { id: "u-1", tenantId: "acme", allTenants: false, isPlatformAdmin: false, permissions: SETUP_RIGHTS } as unknown as Viewer;
const afterSignIn = () => overviewPage(viewer, { from: "sign-in" });

describe("the Quick Setup of a tenant without a database it may add", () => {
    beforeEach(() => {
        // Folders to back up and a destination, but no database and none it may add.
        mocks.reach = { jobs: true, databases: false };
    });

    it("is not where signing in leads", async () => {
        expect(await afterSignIn()).toEqual({ goTo: "/dashboard" });
    });

    it("leads its address back to the Overview", async () => {
        expect(await setupPage(viewer)).toEqual({ goTo: "/dashboard" });
    });
});

describe("the Quick Setup of a tenant that may add a database", () => {
    beforeEach(() => {
        mocks.reach = { jobs: true, databases: true };
    });

    it("is where signing in leads while there is nothing to back up", async () => {
        expect(await afterSignIn()).toEqual({ goTo: "/dashboard/setup" });
    });

    it("opens", async () => {
        expect(await setupPage(viewer)).toMatchObject({ props: { keys: [] } });
    });
});
