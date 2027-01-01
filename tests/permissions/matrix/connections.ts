import { PERMISSIONS } from "@/lib/auth/permissions";
import { APPLIES_LOGIN, KINDS, WHO_USES, WITH_BACKUPS, explain } from "./reasons";
import type { Area } from "./types";

const { CREDENTIALS, DESTINATIONS, JOBS, NOTIFICATIONS, PLATFORM, SOURCES, STORAGE, TENANT_SETTINGS } = PERMISSIONS;

/** What the routes that take a saved login name beside the right to change connections of the kind. */
const SAVED_LOGIN = { ...explain(APPLIES_LOGIN, CREDENTIALS.REVEAL), ...explain(KINDS, SOURCES.VIEW, DESTINATIONS.READ, NOTIFICATIONS.READ) };
const CALLBACK = { [CREDENTIALS.WRITE]: "keeps the new login, whoever lacks it is sent back with a message" };

export const connections: Area = {
    "GET /api/adapters": {
        database: {
            needs: [SOURCES.VIEW],
            also: {
                [PLATFORM.SHARING_READ]: "adds which customers a connection is shared with",
                ...explain("adds the newest backup of each database another tenant shares", STORAGE.READ, STORAGE.RESTORE, STORAGE.DOWNLOAD),
            },
        },
        storage: { needs: [DESTINATIONS.READ] },
        notification: { needs: [NOTIFICATIONS.READ] },
    },
    "POST /api/adapters": {
        database: { needs: [SOURCES.WRITE], also: SAVED_LOGIN },
        storage: { needs: [DESTINATIONS.WRITE] },
        notification: { needs: [NOTIFICATIONS.WRITE] },
    },
    "PUT /api/adapters/[id]": {
        database: { needs: [SOURCES.WRITE], hides: true, also: SAVED_LOGIN },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
        notification: { needs: [NOTIFICATIONS.WRITE], hides: true },
    },
    "DELETE /api/adapters/[id]": {
        database: { needs: [SOURCES.WRITE], hides: true },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
        notification: { needs: [NOTIFICATIONS.WRITE], hides: true },
        permanent: { needs: [DESTINATIONS.WRITE, TENANT_SETTINGS.WRITE], hides: true },
    },
    "GET /api/adapters/[id]/browse": {
        local: { needs: [DESTINATIONS.READ, [JOBS.WRITE, STORAGE.RESTORE]] },
        remote: { needs: [DESTINATIONS.READ] },
    },
    "POST /api/adapters/[id]/clone": {
        database: { needs: [SOURCES.WRITE], hides: true },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
        notification: { needs: [NOTIFICATIONS.WRITE], hides: true },
    },
    "GET /api/adapters/[id]/databases": { needs: [SOURCES.VIEW] },
    "GET /api/adapters/[id]/details": {
        database: { needs: [[SOURCES.VIEW, SOURCES.WRITE]], hides: true, also: explain(WHO_USES, JOBS.READ) },
        storage: { needs: [[DESTINATIONS.READ, DESTINATIONS.WRITE]], hides: true },
        notification: { needs: [[NOTIFICATIONS.READ, NOTIFICATIONS.WRITE]], hides: true },
    },
    "GET /api/adapters/[id]/health-history": {
        database: { needs: [[SOURCES.VIEW, SOURCES.WRITE]], hides: true },
        storage: { needs: [[DESTINATIONS.READ, DESTINATIONS.WRITE]], hides: true },
        notification: { needs: [[NOTIFICATIONS.READ, NOTIFICATIONS.WRITE]], hides: true },
    },
    "POST /api/adapters/[id]/restore-target": { needs: [STORAGE.RESTORE, SOURCES.VIEW] },
    "POST /api/adapters/[id]/ssh-host-key": {
        database: { needs: [SOURCES.WRITE], hides: true },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
        notification: { needs: [NOTIFICATIONS.WRITE], hides: true },
    },
    "DELETE /api/adapters/[id]/ssh-host-key": {
        database: { needs: [SOURCES.WRITE], hides: true },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
        notification: { needs: [NOTIFICATIONS.WRITE], hides: true },
    },
    "GET /api/adapters/[id]/version-history": { needs: [SOURCES.VIEW] },
    "GET /api/adapters/[id]/volumes": {
        local: { needs: [DESTINATIONS.READ, [JOBS.WRITE, STORAGE.RESTORE]] },
        remote: { needs: [DESTINATIONS.READ] },
    },
    "GET /api/adapters/[id]/volumes/sizes": {
        local: { needs: [DESTINATIONS.READ, [JOBS.WRITE, STORAGE.RESTORE]] },
        remote: { needs: [DESTINATIONS.READ] },
    },
    "POST /api/adapters/access-check": {
        database: { needs: [SOURCES.WRITE], also: SAVED_LOGIN },
        storage: { needs: [DESTINATIONS.WRITE] },
        notification: { needs: [NOTIFICATIONS.WRITE] },
    },
    "POST /api/adapters/browse-location": { needs: [DESTINATIONS.WRITE], also: { ...SAVED_LOGIN, ...explain(KINDS, SOURCES.WRITE, NOTIFICATIONS.WRITE) } },
    "POST /api/adapters/bulk": {
        database: { needs: [SOURCES.WRITE], hides: true },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
        notification: { needs: [NOTIFICATIONS.WRITE], hides: true },
        flag: { needs: [DESTINATIONS.WRITE], hides: true },
        permanent: { needs: [DESTINATIONS.WRITE, TENANT_SETTINGS.WRITE], hides: true },
    },
    "POST /api/adapters/check-snapshot": {
        database: { needs: [SOURCES.WRITE], also: SAVED_LOGIN },
        storage: { needs: [DESTINATIONS.WRITE] },
        notification: { needs: [NOTIFICATIONS.WRITE] },
    },
    "POST /api/adapters/database-stats": {
        saved: { needs: [SOURCES.VIEW] },
        form: { needs: [SOURCES.VIEW, SOURCES.WRITE], also: explain(KINDS, DESTINATIONS.READ, DESTINATIONS.WRITE, NOTIFICATIONS.READ, NOTIFICATIONS.WRITE) },
    },
    "POST /api/adapters/database-table-data": {
        saved: { needs: [SOURCES.READ] },
        form: { needs: [SOURCES.READ, SOURCES.WRITE], also: explain(KINDS, SOURCES.VIEW, DESTINATIONS.READ, DESTINATIONS.WRITE, NOTIFICATIONS.READ, NOTIFICATIONS.WRITE) },
    },
    "POST /api/adapters/database-tables": {
        saved: { needs: [SOURCES.READ] },
        form: { needs: [SOURCES.READ, SOURCES.WRITE], also: explain(KINDS, SOURCES.VIEW, DESTINATIONS.READ, DESTINATIONS.WRITE, NOTIFICATIONS.READ, NOTIFICATIONS.WRITE) },
    },
    "POST /api/adapters/dropbox/auth": { needs: [CREDENTIALS.WRITE], apiKey: false },
    "GET /api/adapters/dropbox/callback": { open: "the provider sends the browser back here, the state ties it to the person and the tenant that started", also: CALLBACK },
    "POST /api/adapters/dropbox/validate-token": { needs: [CREDENTIALS.READ] },
    "POST /api/adapters/google-drive/auth": { needs: [CREDENTIALS.WRITE], apiKey: false },
    "GET /api/adapters/google-drive/callback": { open: "the provider sends the browser back here, the state ties it to the person and the tenant that started", also: CALLBACK },
    "POST /api/adapters/google-drive/validate-token": { needs: [CREDENTIALS.READ] },
    "POST /api/adapters/onedrive/auth": { needs: [CREDENTIALS.WRITE], apiKey: false },
    "GET /api/adapters/onedrive/callback": { open: "the provider sends the browser back here, the state ties it to the person and the tenant that started", also: CALLBACK },
    "POST /api/adapters/onedrive/validate-token": { needs: [CREDENTIALS.READ] },
    "POST /api/adapters/test-connection": {
        database: { needs: [SOURCES.WRITE], also: SAVED_LOGIN },
        storage: { needs: [DESTINATIONS.WRITE] },
        notification: { needs: [NOTIFICATIONS.WRITE] },
    },
    "POST /api/adapters/test-ssh": {
        database: { needs: [SOURCES.WRITE], also: { ...SAVED_LOGIN, ...explain(KINDS, NOTIFICATIONS.WRITE) } },
        storage: { needs: [DESTINATIONS.WRITE] },
    },
    "GET /api/databases": { needs: [SOURCES.VIEW], also: explain(WHO_USES, JOBS.READ) },
    "GET /api/databases/list": { needs: [SOURCES.VIEW], also: explain(WHO_USES, JOBS.READ) },
    "POST /api/databases/read": { needs: [SOURCES.VIEW], also: explain(WHO_USES, JOBS.READ) },
    "GET /api/databases/runs": { needs: [SOURCES.VIEW, JOBS.READ] },
    "GET /api/databases/servers": { needs: [SOURCES.VIEW], also: explain(WITH_BACKUPS, STORAGE.READ) },
    "GET /api/databases/servers/[id]": { needs: [SOURCES.VIEW], also: explain(WITH_BACKUPS, STORAGE.READ) },
    "GET /api/databases/servers/[id]/versions": { needs: [SOURCES.VIEW], also: { ...explain(WHO_USES, JOBS.READ), ...explain(WITH_BACKUPS, STORAGE.READ) } },
    "GET /api/system/filesystem": {
        home: { platformAdmin: true },
        customer: { closed: "the folders of the machine belong to the home tenant" },
    },
    "POST /api/system/filesystem/dropbox": { needs: [DESTINATIONS.WRITE], apiKey: false },
    "POST /api/system/filesystem/google-drive": { needs: [DESTINATIONS.WRITE], apiKey: false },
    "POST /api/system/filesystem/onedrive": { needs: [DESTINATIONS.WRITE], apiKey: false },
    "POST /api/system/filesystem/remote": {
        database: { needs: [SOURCES.WRITE], also: { ...SAVED_LOGIN, ...explain(KINDS, NOTIFICATIONS.WRITE) } },
        storage: { needs: [DESTINATIONS.WRITE] },
    },
    "adapter/ssh-host-key.ts forgetSshHostKey": {
        database: { needs: [SOURCES.WRITE], hides: true },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
    },
    "adapter/ssh-host-key.ts trustSshHostKey": {
        database: { needs: [SOURCES.WRITE], hides: true },
        storage: { needs: [DESTINATIONS.WRITE], hides: true },
    },
    "storage/storage-alerts.ts updateStorageAlertSettings": { needs: [DESTINATIONS.WRITE] },
    "storage/storage-alerts.ts updateStorageAlertsOfMany": { needs: [DESTINATIONS.WRITE] },
};
