import { CONFIG, HOST } from "../extras";
import type { Inputs, RouteInput } from "./types";

type Kind = keyof typeof CONFIG;
/** A connection of each kind no job uses, and the adapter it runs on. */
const UNUSED = { database: "free-source", storage: "free-storage", notification: "free-mail" };
const ADAPTER = { database: "mysql", storage: "sftp", notification: "email" };

const ofEachKind = (make: (kind: Kind) => RouteInput) => ({ database: make("database"), storage: make("storage"), notification: make("notification") });
/** What the form of a connection sends. */
const form = (kind: Kind, more: object = {}) => ({ type: kind, adapterId: ADAPTER[kind], name: "Probe", config: CONFIG[kind], ...more });

/** Any key of a host in the form the app stores it. */
export const FINGERPRINT = `SHA256:${"A".repeat(43)}`;
const SSH = { sshHost: HOST, sshPort: 22, sshUsername: "backup", sshAuthType: "password", sshPassword: "test" };
const SQLITE = { adapterId: "sqlite", config: { mode: "ssh", path: "/srv/shop.db", host: HOST, port: 22, username: "backup", authType: "password", password: "test" } };

const ONLY_DATABASES = "only an adapter for databases lists any";

const signInToDrive = { body: { credentialId: "acme-oauth" } };
const backFromDrive = { query: {} };
const docker = { local: { params: { id: "local-docker" } }, remote: { params: { id: "remote-docker" } } };

export const connections: Inputs = {
    "GET /api/adapters": ofEachKind((kind) => ({ query: { type: kind } })),
    "POST /api/adapters": ofEachKind((kind) => ({ body: form(kind) })),
    "PUT /api/adapters/[id]": ofEachKind((kind) => ({ params: { id: UNUSED[kind] }, body: form(kind) })),
    "DELETE /api/adapters/[id]": {
        ...ofEachKind((kind) => ({ params: { id: UNUSED[kind] }, query: {} })),
        permanent: { params: { id: UNUSED.storage }, query: { permanently: "true" } },
    },
    "GET /api/adapters/[id]/browse": { local: { params: { id: "local-folder" }, query: {} }, remote: { params: { id: "free-storage" }, query: {} } },
    "POST /api/adapters/[id]/clone": ofEachKind((kind) => ({ params: { id: UNUSED[kind] } })),
    "GET /api/adapters/[id]/details": ofEachKind((kind) => ({ params: { id: UNUSED[kind] } })),
    "GET /api/adapters/[id]/health-history": ofEachKind((kind) => ({ params: { id: UNUSED[kind] } })),
    "POST /api/adapters/[id]/restore-target": { params: { id: "free-sqlite" }, body: { databases: [{ originalName: "shop.db", targetPath: "/srv/shop-copy.db" }] } },
    "POST /api/adapters/[id]/ssh-host-key": {
        ...ofEachKind((kind) => ({ params: { id: UNUSED[kind] }, body: { fingerprint: FINGERPRINT } })),
        database: { params: { id: "free-sqlite" }, body: { fingerprint: FINGERPRINT } },
        notification: { params: { id: UNUSED.notification }, body: { fingerprint: FINGERPRINT }, stopsEarly: "no channel opens an SSH login" },
    },
    "DELETE /api/adapters/[id]/ssh-host-key": ofEachKind((kind) => ({ params: { id: UNUSED[kind] } })),
    "GET /api/adapters/[id]/volumes": docker,
    "GET /api/adapters/[id]/volumes/sizes": docker,
    "POST /api/adapters/access-check": {
        database: { body: form("database") },
        storage: { body: form("storage"), stopsEarly: ONLY_DATABASES },
        notification: { body: form("notification"), stopsEarly: ONLY_DATABASES },
    },
    "POST /api/adapters/browse-location": { body: form("storage", { path: "" }) },
    "POST /api/adapters/bulk": {
        ...ofEachKind((kind) => ({ body: { action: "delete", ids: [UNUSED[kind]] } })),
        flag: { body: { action: "mark-air-gapped", ids: [UNUSED.storage] } },
        permanent: { body: { action: "delete", permanently: true, ids: [UNUSED.storage] } },
    },
    "POST /api/adapters/check-snapshot": ofEachKind((kind) => ({ body: form(kind) })),
    "POST /api/adapters/database-stats": { saved: { body: { sourceId: "acme-source" } }, form: { body: form("database") } },
    "POST /api/adapters/database-tables": { saved: { body: { sourceId: "acme-source", database: "shop" } }, form: { body: form("database", { database: "shop" }) } },
    "POST /api/adapters/database-table-data": {
        saved: { body: { sourceId: "acme-source", database: "shop", table: "orders" } },
        form: { body: form("database", { database: "shop", table: "orders" }) },
    },
    "POST /api/adapters/dropbox/auth": signInToDrive,
    "POST /api/adapters/google-drive/auth": signInToDrive,
    "POST /api/adapters/onedrive/auth": signInToDrive,
    "GET /api/adapters/dropbox/callback": backFromDrive,
    "GET /api/adapters/google-drive/callback": backFromDrive,
    "GET /api/adapters/onedrive/callback": backFromDrive,
    "POST /api/adapters/dropbox/validate-token": signInToDrive,
    "POST /api/adapters/google-drive/validate-token": signInToDrive,
    "POST /api/adapters/onedrive/validate-token": signInToDrive,
    "POST /api/adapters/test-connection": ofEachKind((kind) => ({ body: form(kind) })),
    "POST /api/adapters/test-ssh": {
        database: { body: form("database", { config: { ...CONFIG.database, ...SSH, connectionMode: "ssh" } }) },
        storage: { body: form("storage", { adapterId: "docker-volume", config: { ...SSH, connectionMode: "ssh" } }) },
    },
    "GET /api/databases/runs": { query: { from: "2026-11-01", until: "2026-12-01" } },
    "GET /api/system/filesystem": { home: { worksIn: "default", query: { path: "/" } }, customer: { query: { path: "/" } } },
    "POST /api/system/filesystem/dropbox": signInToDrive,
    "POST /api/system/filesystem/google-drive": signInToDrive,
    "POST /api/system/filesystem/onedrive": signInToDrive,
    "POST /api/system/filesystem/remote": { database: { body: { ...SQLITE, path: "/srv" } }, storage: { body: form("storage", { path: "/backups" }) } },
    "adapter/ssh-host-key.ts forgetSshHostKey": { database: { args: () => ["free-sqlite"] }, storage: { args: () => ["free-storage"] } },
    "adapter/ssh-host-key.ts trustSshHostKey": { database: { args: () => ["free-sqlite", FINGERPRINT] }, storage: { args: () => ["free-storage", FINGERPRINT] } },
    "storage/storage-alerts.ts updateStorageAlertSettings": {
        args: () => ["acme-nas", { usageSpikeEnabled: true, usageSpikeThresholdPercent: 50, storageLimitEnabled: false, storageLimitBytes: 0, missingBackupEnabled: false, missingBackupHours: 48 }],
    },
    "storage/storage-alerts.ts updateStorageAlertsOfMany": { args: () => [["acme-nas"], { usageSpike: { enabled: true, percent: 50 } }] },
};
