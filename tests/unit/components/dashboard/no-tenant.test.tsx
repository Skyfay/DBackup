/**
 * An account that works in no tenant yet, like everyone without a group after the upgrade from
 * v4.0.2: the frame of the dashboard and the Overview open for it without reading any data of a
 * tenant, which would refuse it and take every page down with it.
 */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NoTenantNote } from "@/components/dashboard/no-tenant-note";
import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import "@/lib/testing/prisma-mock";

const mocks = vi.hoisted(() => ({
    viewer: null as Record<string, unknown> | null,
    showsQuickSetup: vi.fn(),
    hasNothingToBackUp: vi.fn(),
    getDashboardOverview: vi.fn(),
}));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers() }));
vi.mock("@/client/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => ({ user: { id: "u-anna" }, session: { id: "s-1" } }) } } }));
vi.mock("@/lib/auth/access-control", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth/access-control")>()),
    getViewer: async () => mocks.viewer,
    getUserPermissions: async () => (mocks.viewer?.permissions as string[] | undefined) ?? [],
}));
vi.mock("@/services/dashboard/start-page", () => ({
    showsQuickSetup: (...args: unknown[]) => mocks.showsQuickSetup(...args),
    hasNothingToBackUp: (...args: unknown[]) => mocks.hasNothingToBackUp(...args),
    // A tenant that backs up with jobs of its own, like every tenant before customers.
    ownBackupReach: async () => ({ jobs: true, databases: true }),
}));
vi.mock("@/services/dashboard/overview-service", () => ({ getDashboardOverview: (...args: unknown[]) => mocks.getDashboardOverview(...args) }));
vi.mock("@/server/actions/tenant/tenant", () => ({ getTenantSummaries: vi.fn() }));
vi.mock("@/services/system/update-service", () => ({ updateService: { getUpdateInfo: async () => ({ currentVersion: "4.1.0", latestVersion: null, updateAvailable: false }) } }));
vi.mock("@/services/user/preference-service", async () => {
    const { DEFAULT_TASK_COLORS } = await import("@/lib/core/task-colors");
    return { getTableDefaults: async () => ({}), getTaskColors: async () => DEFAULT_TASK_COLORS };
});
vi.mock("@/services/trash/trash-service", () => ({ getTrashDays: async () => 30 }));
vi.mock("@/services/system/system-settings-service", () => ({ getInstanceName: async () => null }));
// With two tenants the layout reads the name of the home tenant, which the platform goes by.
vi.mock("@/services/tenant/tenant-service", () => ({
    tenantService: { switchable: async () => [], count: async () => 2, find: async (id: string) => ({ id, name: "Platform" }) },
}));

const { dashboardShell } = await import("@/server/pages/shell");
const { overviewPage } = await import("@/server/pages/overview");

const shell = () => dashboardShell(mocks.viewer as unknown as Viewer);

const viewer = (fields: Record<string, unknown>) => ({
    id: "u-anna",
    name: "Anna",
    tenantId: null,
    allTenants: false,
    isPlatformAdmin: false,
    permissions: [],
    role: null,
    platformGroup: null,
    opensAllTenants: false,
    ...fields,
});

beforeEach(() => {
    vi.clearAllMocks();
    mocks.showsQuickSetup.mockResolvedValue(true);
    mocks.hasNothingToBackUp.mockResolvedValue(true);
    mocks.getDashboardOverview.mockRejectedValue(new Error("TenantScopeError"));
});

describe("an account that works in no tenant", () => {
    it("opens the frame of the dashboard without asking a tenant whether it needs the Quick Setup", async () => {
        mocks.viewer = viewer({});

        expect((await shell()).view).toMatchObject({ showQuickSetup: false });
        expect(mocks.showsQuickSetup).not.toHaveBeenCalled();
    });

    it("sees a calm note with the way to the own profile on the Overview, also right after signing in", async () => {
        mocks.viewer = viewer({});

        expect(await overviewPage(mocks.viewer as unknown as Viewer, { from: "sign-in" })).toEqual({ props: { model: null } });
        render(<NoTenantNote />);

        expect(screen.getByRole("heading", { name: "You work in no tenant yet" })).toBeInTheDocument();
        expect(screen.getByText(/invitation link/)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Open your profile" })).toHaveAttribute("href", "/dashboard/profile");
        expect(mocks.getDashboardOverview).not.toHaveBeenCalled();
        expect(mocks.hasNothingToBackUp).not.toHaveBeenCalled();
    });

    it("still gets the Quick Setup by the data of the tenant once it works in one", async () => {
        mocks.viewer = viewer({ tenantId: "default" });

        expect((await shell()).view).toMatchObject({ showQuickSetup: true });
        expect(mocks.showsQuickSetup).toHaveBeenCalledTimes(1);
    });
});

describe("New tenant in the head of the sidebar", () => {
    const create = async () => (await shell()).tenantAccess.create;
    const tenantsWrite = [PERMISSIONS.PLATFORM.TENANTS_READ, PERMISSIONS.PLATFORM.TENANTS_WRITE];

    it("is offered to a platform admin", async () => {
        mocks.viewer = viewer({ tenantId: "default", isPlatformAdmin: true });

        expect(await create()).toBe(true);
    });

    it("is offered to a platform group that reaches every tenant", async () => {
        mocks.viewer = viewer({ tenantId: "default", permissions: tenantsWrite, platformGroup: { id: "pg-1", name: "Support", allTenants: true } });

        expect(await create()).toBe(true);
    });

    it("is not offered to a platform group of some tenants, which could never open the new one", async () => {
        mocks.viewer = viewer({ tenantId: "acme", permissions: tenantsWrite, platformGroup: { id: "pg-2", name: "Acme team", allTenants: false } });

        expect(await create()).toBe(false);
    });
});
