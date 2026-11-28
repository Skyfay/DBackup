/**
 * Test connection of a directory source writes nothing: a source is only read, and often mounted or
 * shared read-only on purpose, so a write test would fail a source that works.
 */
import { describe, expect, it, vi } from "vitest";
import { testSource } from "@/services/adapters/source-test";

const source = (overrides: Record<string, unknown> = {}) => ({
    id: "local-filesystem",
    name: "Local",
    configSchema: {} as never,
    ping: vi.fn().mockResolvedValue({ success: true, message: "Read access to /data verified" }),
    test: vi.fn().mockResolvedValue({ success: false, message: "EROFS: read-only file system" }),
    browseDirectories: vi.fn().mockResolvedValue([{ name: "app", path: "app" }, { name: "db", path: "db" }]),
    ...overrides,
});

describe("the connection test of a directory source", () => {
    it("passes a read-only source without the write test", async () => {
        const adapter = source();

        const result = await testSource(adapter, { basePath: "/data" });

        expect(result.success).toBe(true);
        expect(result.message).toContain("2 folders at the root");
        expect(adapter.test).not.toHaveBeenCalled();
        expect(adapter.ping).toHaveBeenCalledWith({ basePath: "/data" }, expect.anything(), { role: "SOURCE" });
    });

    it("fails when the source does not answer", async () => {
        const adapter = source({ ping: vi.fn().mockResolvedValue({ success: false, message: "Access failed: ENOENT" }) });

        const result = await testSource(adapter, { basePath: "/data" });

        expect(result).toEqual({ success: false, message: "Access failed: ENOENT" });
        expect(adapter.browseDirectories).not.toHaveBeenCalled();
    });

    it("fails when the root of the source cannot be listed", async () => {
        const adapter = source({ browseDirectories: vi.fn().mockRejectedValue(new Error("EACCES: permission denied")) });

        const result = await testSource(adapter, { basePath: "/data" });

        expect(result.success).toBe(false);
        expect(result.message).toContain("EACCES");
    });

    it("falls back to the full test only for an adapter with no other check", async () => {
        const adapter = source({ ping: undefined, browseDirectories: undefined, test: vi.fn().mockResolvedValue({ success: true, message: "OK" }) });

        const result = await testSource(adapter, {});

        expect(result.success).toBe(true);
        expect(adapter.test).toHaveBeenCalled();
    });
});
