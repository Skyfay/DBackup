import { BACKUP, CONFIG_BACKUP } from "../extras";
import { linkToken, selectionToken } from "./tokens";
import type { Inputs } from "./types";

/** The same call on a backup of a job and on a configuration backup of the home tenant. */
const each = <T extends object>(make: (file: string, destinationId: string) => T, params = true) => ({
    backup: make(BACKUP, "acme-nas"),
    configBackup: { worksIn: "default", ...(params ? { params: { id: "home-storage" } } : {}), ...make(CONFIG_BACKUP, "home-storage") },
});
const ofEach = each((file) => ({ body: { file } }));
const restore = (targetSourceId: string, target: object, more: object = {}) => ({ body: { file: BACKUP, targetSourceId, databaseMapping: [{ originalName: "shop", selected: true, ...target }], ...more } });
const restoreFiles = (target: object, more: object = {}) => ({ body: { file: BACKUP, target, ...more } });

export const backups: Inputs = {
    "POST /api/storage/[id]/analyze": ofEach,
    "POST /api/storage/[id]/browse-archive": ofEach,
    "POST /api/storage/[id]/check-path": { params: { id: "free-storage" }, body: { path: "/backups/shop" } },
    "GET /api/storage/[id]/download": each((file) => ({ query: { file } })),
    "POST /api/storage/[id]/download": ofEach,
    "GET /api/storage/[id]/download-url": { query: (who) => ({ token: linkToken(who) }) },
    "POST /api/storage/[id]/download-url": ofEach,
    "DELETE /api/storage/[id]/files": each((path) => ({ body: { path } })),
    "POST /api/storage/[id]/files/bulk": each((path) => ({ body: { action: "delete", paths: [path] } })),
    "POST /api/storage/[id]/restore": {
        rename: restore("acme-source", { targetName: "shop_copy" }),
        anotherPath: restore("free-sqlite", { targetPath: "/etc/cron.d/shop" }),
        addToConnection: restore("free-sqlite", { targetName: "shop_copy.db" }, { addToConnection: true }),
        ownServer: { ...restore("home-sqlite", { targetPath: "/srv/shop.db" }), worksIn: "default", params: { id: "home-storage" } },
        configBackup: { body: { ...restore("home-sqlite", { targetName: "shop_copy.db" }).body, file: CONFIG_BACKUP }, worksIn: "default", params: { id: "home-storage" } },
    },
    "GET /api/storage/[id]/restore-files": { query: (who) => ({ token: selectionToken(who) }) },
    "POST /api/storage/[id]/restore-files": {
        download: restoreFiles({ kind: "download" }),
        origin: restoreFiles({ kind: "origin" }),
        storage: restoreFiles({ kind: "storage", configId: "free-storage", basePath: "restored" }),
        dryRun: restoreFiles({ kind: "origin" }, { dryRun: true }),
        configBackup: { body: { file: CONFIG_BACKUP, target: { kind: "download" } }, worksIn: "default", params: { id: "home-storage" } },
    },
    "POST /api/storage/[id]/verify": ofEach,
    "POST /api/storage/[id]/verify-async": ofEach,
    "GET /api/storage/explorer/backup": { query: { path: BACKUP } },
    "GET /api/storage/explorer/execution": { query: { path: BACKUP } },
    "POST /api/storage/explorer/refresh": { body: { destinationIds: ["acme-nas"] } },
    "GET /api/storage/public-download": { query: () => ({ token: linkToken({ userId: "root", tenantId: "acme" }) }) },
    "GET /api/storage/verify-copies": { query: { executionId: "acme-check" } },
    "POST /api/storage/verify-copies": each((file, destinationId) => ({ body: { copies: [{ destinationId, file }] } }), false),
    "storage/lock.ts lockBackup": each((file, destinationId) => ({ args: () => [destinationId, file] }), false),
};
