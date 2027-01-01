// @vitest-environment node
/** What a page hands to a field that picks a connection: its name, type and state, and its address only for whoever may read it. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AdapterListItemDTO } from "@/lib/adapters/dto";
import { toConnectionChoices } from "@/services/adapters/connection-choices";

const item = (overrides: Partial<AdapterListItemDTO> = {}): AdapterListItemDTO => ({
    id: "shop", name: "Shop", type: "database", adapterId: "mysql", config: JSON.stringify({ host: "db.internal", port: 3306, user: "backup" }),
    secretStatus: { password: true }, hostLocal: "reaches the server", metadata: JSON.stringify({ engineVersion: "16.2", sshHostKey: "SHA256:pin" }),
    createdAt: new Date(0), updatedAt: new Date(0), primaryCredentialId: "login", sshCredentialId: null, defaultRetentionPolicyId: null,
    lastHealthCheck: null, lastStatus: "OFFLINE", lastError: "connect ECONNREFUSED 10.0.0.5", consecutiveFailures: 2, storageRole: "DESTINATION",
    supportsBrowse: false, tenantId: "acme", ...overrides,
});

describe("the connections a field picks from", () => {
    it("carry what the field shows and nothing else of the connection", () => {
        expect(toConnectionChoices([item()], true)).toEqual([{
            id: "shop", name: "Shop", type: "database", adapterId: "mysql", storageRole: "DESTINATION", supportsBrowse: false, lastStatus: "OFFLINE",
            address: "db.internal:3306", metadata: JSON.stringify({ engineVersion: "16.2" }),
        }]);
    });

    it("say where they point only to someone who may read connections of their type", () => {
        const [choice] = toConnectionChoices([item()], false);
        expect(choice.address).toBeNull();
        expect(choice.name).toBe("Shop");
        expect(JSON.stringify(choice)).not.toContain("db.internal");
    });

    it("name who shares one, without its address or the recipients of a channel", () => {
        const provided = { providerId: "msp", providerName: "MSP", encryptedOnly: true, ownRecipients: true, recipients: ["ops@acme.example"] };
        const [choice] = toConnectionChoices([item({ provided })], true);
        expect(choice.address).toBeNull();
        expect(choice.provided).toEqual({ providerName: "MSP", encryptedOnly: true });
    });

    it("keep the air-gapped switch and survive broken metadata", () => {
        const choices = toConnectionChoices([item({ metadata: JSON.stringify({ airGapped: true }) }), item({ metadata: "{" }), item({ metadata: null })], true);
        expect(choices.map((choice) => choice.metadata)).toEqual([JSON.stringify({ airGapped: true }), null, null]);
    });

    it("are what every page and page model hands over, never the rows of the connection lists", () => {
        const SRC = path.resolve(__dirname, "../../../src");
        const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
            const full = path.join(dir, entry.name);
            return entry.isDirectory() ? files(full) : /\.tsx?$/.test(entry.name) ? [full] : [];
        });
        // The two that define the lists.
        const own = ["lib/adapters/dto.ts", "services/sharing/connection-options.ts"];
        const raw = files(SRC)
            .map((file) => ({ name: path.relative(SRC, file), code: fs.readFileSync(file, "utf8") }))
            .filter(({ name, code }) => !own.includes(name) && /\b(getAdapterOptions|connectionOptions)\(/.test(code) && !/\btoConnectionChoices\(/.test(code))
            .map(({ name }) => name);
        expect(raw, "Map the connections with toConnectionChoices").toEqual([]);
    });
});
