import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/lib/testing/prisma-mock";
import { PermissionError } from "@/lib/logging/errors";
import { PERMISSIONS } from "@/lib/auth/permissions";

const mocks = vi.hoisted(() => ({
    allowed: true,
    viewer: { id: "admin", tenantId: "acme" as string | null, allTenants: false },
    checkPermission: vi.fn(),
    apply: vi.fn(),
    audit: vi.fn(),
}));

vi.mock("@/lib/auth/access-control", () => ({
    checkPermission: vi.fn(async (permission: string) => {
        mocks.checkPermission(permission);
        if (!mocks.allowed) throw new PermissionError(permission);
        return mocks.viewer;
    }),
}));
vi.mock("@/services/storage/storage-alert-service", () => ({ saveAlertConfig: vi.fn(), getAlertConfig: vi.fn() }));
vi.mock("@/services/storage/storage-alert-changes", () => ({ applyAlertChanges: mocks.apply, saveDestinationAlerts: vi.fn() }));
vi.mock("@/services/audit-service", () => ({ auditService: { log: mocks.audit } }));

const { updateStorageAlertsOfMany } = await import("@/server/actions/storage/storage-alerts");

describe("changing the alerts of several destinations in one step", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.allowed = true;
        mocks.viewer = { id: "admin", tenantId: "acme", allTenants: false };
        mocks.apply.mockResolvedValue({ result: { succeeded: ["nas", "r2"], failed: [] }, names: ["NAS Backups", "Cloudflare R2"] });
    });

    it("hands the set alerts on and answers with what each destination did", async () => {
        const result = await updateStorageAlertsOfMany(["nas", "r2"], { missingBackup: { enabled: true, hours: 24 }, usageSpike: { enabled: false } });

        expect(result).toEqual({ success: true, data: { succeeded: ["nas", "r2"], failed: [] } });
        expect(mocks.apply).toHaveBeenCalledWith(["nas", "r2"], { missingBackup: { enabled: true, hours: 24 }, usageSpike: { enabled: false } });
    });

    it("writes one entry for the batch with how many destinations took the change and their names", async () => {
        mocks.apply.mockResolvedValue({ result: { succeeded: ["nas"], failed: [{ id: "r2", error: "This destination does not exist anymore" }] }, names: ["NAS Backups"] });

        await updateStorageAlertsOfMany(["nas", "r2"], { usageSpike: { enabled: false } });

        expect(mocks.audit).toHaveBeenCalledTimes(1);
        expect(mocks.audit).toHaveBeenCalledWith("admin", "UPDATE", "ADAPTER", { area: "Storage alerts", bulk: true, requested: 2, succeeded: 1, failed: 1, names: ["NAS Backups"] });
    });

    it("turns down an alert switched on without its value, and a request that changes nothing", async () => {
        expect(await updateStorageAlertsOfMany(["nas"], { storageLimit: { enabled: true } })).toEqual({ success: false, error: "Turning the storage limit alert on needs a size" });
        expect(await updateStorageAlertsOfMany(["nas"], {})).toEqual({ success: false, error: "Nothing to change" });
        expect(mocks.apply).not.toHaveBeenCalled();
        expect(mocks.audit).not.toHaveBeenCalled();
    });

    it("needs the permission to change destinations, not the one of the instance settings", async () => {
        mocks.allowed = false;

        await expect(updateStorageAlertsOfMany(["nas"], { usageSpike: { enabled: false } })).rejects.toBeInstanceOf(PermissionError);
        expect(mocks.checkPermission).toHaveBeenCalledWith(PERMISSIONS.DESTINATIONS.WRITE);
        expect(mocks.apply).not.toHaveBeenCalled();
    });

    it("changes nothing in All tenants, where the destinations of every tenant show", async () => {
        mocks.viewer = { id: "admin", tenantId: null, allTenants: true };

        expect(await updateStorageAlertsOfMany(["nas"], { usageSpike: { enabled: false } })).toEqual({ success: false, error: "Open the tenant of the destination to change its alerts." });
        expect(mocks.apply).not.toHaveBeenCalled();
        expect(mocks.audit).not.toHaveBeenCalled();
    });
});
