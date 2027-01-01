import { beforeEach, describe, expect, it, vi } from "vitest";

/** The offer to back up the new file of a restore from then on. */

const mocks = vi.hoisted(() => ({ update: vi.fn(), log: vi.fn(async () => undefined) }));

vi.mock("@/lib/prisma", () => ({
    default: {
        adapterConfig: {
            findUnique: async () => ({ id: "src", name: "Shops", adapterId: "sqlite", tenantId: "default", config: JSON.stringify({ mode: "ssh", databases: [{ name: "shop.db", path: "/data/shop.db" }] }) }),
        },
    },
}));
vi.mock("@/services/adapters/adapter-update", () => ({ updateAdapter: mocks.update }));
vi.mock("@/services/audit-service", () => ({ auditService: { logFor: mocks.log } }));

import { addRestoredFile, withAddedFile } from "@/services/restore/added-files";
import type { FileTarget } from "@/services/restore/file-targets";
import type { RestoreInput } from "@/services/restore/types";

const input = { targetSourceId: "src", addToConnection: true, caller: { userId: "u" } } as unknown as RestoreInput;
const target = (state: FileTarget["state"]): FileTarget => ({ originalName: "shop.db", state, database: null, path: "/srv/app2/shop.db", newFolders: [] });

beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockResolvedValue({ changes: {} });
});

describe("adding the new file of a restore to its connection", () => {
    it.each(["new", "unchecked"] as const)("adds a target that is %s and writes it into the audit log", async (state) => {
        const lines: string[] = [];
        await addRestoredFile(input, target(state), (line) => lines.push(line));

        expect(mocks.update.mock.calls[0][1].config.databases.map((entry: { path: string }) => entry.path)).toEqual(["/data/shop.db", "/srv/app2/shop.db"]);
        expect(mocks.log).toHaveBeenCalledOnce();
        expect(lines[0]).toContain("Added /srv/app2/shop.db to Shops");
    });

    it.each(["saved", "unsaved"] as const)("leaves the connection alone for a target that is %s", async (state) => {
        await addRestoredFile(input, target(state), () => {});
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it("does nothing unless the request asked for it", async () => {
        await addRestoredFile({ ...input, addToConnection: false }, target("new"), () => {});
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it("keeps the restore when the connection cannot be changed", async () => {
        mocks.update.mockRejectedValue(new Error("no"));
        const lines: [string, string | undefined][] = [];
        await addRestoredFile(input, target("new"), (line, level) => lines.push([line, level]));
        expect(lines).toEqual([[expect.stringContaining("is restored, but it could not be added"), "warning"]]);
    });

    it("names a second Firebird file of one name apart", () => {
        const { config, name } = withAddedFile("firebird", { databases: [{ name: "shop", path: "/a/shop.fdb" }] }, "/b/shop.fdb");
        expect(name).toBe("shop-2");
        expect(config.databases).toEqual([{ name: "shop", path: "/a/shop.fdb" }, { name: "shop-2", path: "/b/shop.fdb" }]);
    });
});
