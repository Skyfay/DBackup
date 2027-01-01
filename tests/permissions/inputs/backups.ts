import { BACKUP } from "../extras";
import { linkToken, selectionToken } from "./tokens";
import type { Inputs } from "./types";

const ofBackup = { body: { file: BACKUP } };
const restoreFiles = (target: object, more: object = {}) => ({ body: { file: BACKUP, target, ...more } });

export const backups: Inputs = {
    "POST /api/storage/[id]/analyze": ofBackup,
    "POST /api/storage/[id]/browse-archive": ofBackup,
    "POST /api/storage/[id]/check-path": { params: { id: "free-storage" }, body: { path: "/backups/shop" } },
    "GET /api/storage/[id]/download": { query: { file: BACKUP } },
    "POST /api/storage/[id]/download": ofBackup,
    "GET /api/storage/[id]/download-url": { query: (who) => ({ token: linkToken(who) }) },
    "POST /api/storage/[id]/download-url": ofBackup,
    "DELETE /api/storage/[id]/files": { body: { path: BACKUP }, query: { path: BACKUP } },
    "POST /api/storage/[id]/files/bulk": { body: { action: "delete", paths: [BACKUP] } },
    "POST /api/storage/[id]/restore": { body: { file: BACKUP, targetSourceId: "acme-source", databaseMapping: [{ originalName: "shop", targetName: "shop_copy", selected: true }] } },
    "GET /api/storage/[id]/restore-files": { query: (who) => ({ token: selectionToken(who) }) },
    "POST /api/storage/[id]/restore-files": {
        download: restoreFiles({ kind: "download" }),
        origin: restoreFiles({ kind: "origin" }),
        storage: restoreFiles({ kind: "storage", configId: "free-storage", basePath: "restored" }),
        dryRun: restoreFiles({ kind: "origin" }, { dryRun: true }),
    },
    "POST /api/storage/[id]/verify": ofBackup,
    "POST /api/storage/[id]/verify-async": ofBackup,
    "GET /api/storage/explorer/backup": { query: { path: BACKUP } },
    "GET /api/storage/explorer/execution": { query: { path: BACKUP } },
    "POST /api/storage/explorer/refresh": { body: { destinationIds: ["acme-nas"] } },
    "GET /api/storage/public-download": { query: () => ({ token: linkToken({ userId: "root", tenantId: "acme" }) }) },
    "GET /api/storage/verify-copies": { query: { executionId: "acme-check" } },
    "POST /api/storage/verify-copies": { body: { copies: [{ destinationId: "acme-nas", file: BACKUP }] } },
    "storage/lock.ts lockBackup": { args: () => ["acme-nas", BACKUP] },
};
