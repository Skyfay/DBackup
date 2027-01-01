import { BACKUP, CONFIG_BACKUP } from "../extras";
import type { Inputs } from "./types";

const KEY_HEX = "ab".repeat(32);
const login = { name: "Probe", type: "USERNAME_PASSWORD", data: { username: "backup", password: "test" } };
const params = { id: "free-credential" };

export const vault: Inputs = {
    "POST /api/credentials": { body: login },
    "PUT /api/credentials/[id]": { params, body: { name: "Probe" } },
    "DELETE /api/credentials/[id]": { delete: { params, query: {} }, permanent: { params, query: { permanently: "true" } } },
    "POST /api/credentials/bulk": {
        delete: { body: { action: "delete", ids: [params.id] } },
        permanent: { body: { action: "delete", ids: [params.id], permanently: true } },
    },
    "POST /api/vault/recovery-kit": { body: { ids: ["acme-key"] } },
    "backup/encryption.ts bulkDeleteEncryptionProfiles": { delete: { args: () => [["free-key"]] }, permanent: { args: () => [["free-key"], { permanently: true }] } },
    "backup/encryption.ts createEncryptionProfile": { args: () => ["Probe"] },
    "backup/encryption.ts deleteEncryptionProfile": { delete: { args: () => ["free-key"] }, permanent: { args: () => ["free-key", { permanently: true }] } },
    "backup/encryption.ts importEncryptionProfile": { args: () => ["Probe", KEY_HEX] },
    "backup/encryption.ts inspectEncryptionKey": { args: () => [KEY_HEX] },
    "backup/encryption.ts recoverEncryptionKeyAction": {
        backup: { args: () => ["acme-nas", BACKUP, KEY_HEX] },
        configBackup: { worksIn: "default", args: () => ["home-storage", CONFIG_BACKUP, KEY_HEX] },
    },
    "backup/encryption.ts revealMasterKey": { args: () => ["acme-key"] },
    "backup/encryption.ts updateEncryptionProfile": { args: () => ["free-key", { name: "Probe" }] },
};
