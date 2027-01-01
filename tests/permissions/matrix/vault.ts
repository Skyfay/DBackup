import { PERMISSIONS } from "@/lib/auth/permissions";
import type { Area } from "./types";

const { CREDENTIALS, JOBS, STORAGE, TENANT_SETTINGS, VAULT } = PERMISSIONS;

export const vault: Area = {
    "GET /api/credentials": { needs: [CREDENTIALS.READ] },
    "POST /api/credentials": { needs: [CREDENTIALS.WRITE] },
    "GET /api/credentials/[id]": { needs: [CREDENTIALS.READ] },
    "PUT /api/credentials/[id]": { needs: [CREDENTIALS.WRITE] },
    "DELETE /api/credentials/[id]": {
        delete: { needs: [CREDENTIALS.DELETE] },
        permanent: { needs: [CREDENTIALS.DELETE, TENANT_SETTINGS.WRITE] },
    },
    "GET /api/credentials/[id]/reveal": { needs: [CREDENTIALS.REVEAL] },
    "GET /api/credentials/[id]/usage": { needs: [CREDENTIALS.READ] },
    "POST /api/credentials/bulk": {
        delete: { needs: [CREDENTIALS.DELETE] },
        permanent: { needs: [CREDENTIALS.DELETE, TENANT_SETTINGS.WRITE] },
    },
    "GET /api/vault/credentials": { needs: [VAULT.READ, CREDENTIALS.READ] },
    "GET /api/vault/keys": { needs: [VAULT.READ] },
    "POST /api/vault/recovery-kit": { needs: [VAULT.WRITE] },
    "backup/encryption.ts bulkDeleteEncryptionProfiles": {
        delete: { needs: [VAULT.WRITE] },
        permanent: { needs: [VAULT.WRITE, TENANT_SETTINGS.WRITE] },
    },
    "backup/encryption.ts createEncryptionProfile": { needs: [VAULT.WRITE] },
    "backup/encryption.ts deleteEncryptionProfile": {
        delete: { needs: [VAULT.WRITE] },
        permanent: { needs: [VAULT.WRITE, TENANT_SETTINGS.WRITE] },
    },
    "backup/encryption.ts getEncryptionProfiles": { needs: [[JOBS.READ, JOBS.WRITE, VAULT.READ, VAULT.WRITE]] },
    "backup/encryption.ts getPlatformEncryptionProfiles": { platformAdmin: true },
    "backup/encryption.ts importEncryptionProfile": { needs: [VAULT.WRITE] },
    "backup/encryption.ts inspectEncryptionKey": { needs: [VAULT.WRITE] },
    "backup/encryption.ts recoverEncryptionKeyAction": {
        backup: { needs: [STORAGE.READ, VAULT.WRITE] },
        configBackup: { platformAdmin: true },
    },
    "backup/encryption.ts revealMasterKey": { needs: [VAULT.WRITE] },
    "backup/encryption.ts updateEncryptionProfile": { needs: [VAULT.WRITE] },
};
