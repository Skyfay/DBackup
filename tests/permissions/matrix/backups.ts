import { PERMISSIONS } from "@/lib/auth/permissions";
import type { Area, Row } from "./types";

const { SOURCES, STORAGE } = PERMISSIONS;

/** A copy of the whole database of DBackup with its keys, whatever rights a group gives. */
const configBackup: Row = { platformAdmin: true };
/** The same where a caller of another tenant does not even find the destination. */
const hiddenConfigBackup: Row = { ...configBackup, hides: true };
const READS_NAMES = "the guard of the target needs the names of the databases, which are read from the backup";

export const backups: Area = {
    "POST /api/storage/[id]/analyze": { backup: { needs: [[STORAGE.DOWNLOAD, STORAGE.RESTORE]] }, configBackup },
    "POST /api/storage/[id]/browse-archive": { backup: { needs: [[STORAGE.DOWNLOAD, STORAGE.RESTORE]] }, configBackup },
    "POST /api/storage/[id]/check-path": { needs: [STORAGE.RESTORE] },
    "GET /api/storage/[id]/download": { backup: { needs: [STORAGE.DOWNLOAD] }, configBackup },
    "POST /api/storage/[id]/download": { backup: { needs: [STORAGE.DOWNLOAD] }, configBackup },
    "GET /api/storage/[id]/download-url": { needs: [STORAGE.DOWNLOAD] },
    "POST /api/storage/[id]/download-url": {
        backup: { needs: [STORAGE.DOWNLOAD] },
        configBackup: { closed: "a configuration backup is never handed out through a link", hides: true },
    },
    "GET /api/storage/[id]/files": { needs: [STORAGE.READ] },
    "DELETE /api/storage/[id]/files": { backup: { needs: [STORAGE.DELETE] }, configBackup },
    "POST /api/storage/[id]/files/bulk": { backup: { needs: [STORAGE.DELETE] }, configBackup },
    "GET /api/storage/[id]/history": { needs: [STORAGE.READ] },
    "POST /api/storage/[id]/restore": {
        rename: { needs: [STORAGE.RESTORE] },
        anotherPath: { needs: [STORAGE.RESTORE, SOURCES.WRITE], readsFirst: READS_NAMES },
        addToConnection: { needs: [STORAGE.RESTORE, SOURCES.WRITE], readsFirst: READS_NAMES },
        ownServer: { platformAdmin: true, hides: true, readsFirst: READS_NAMES },
        configBackup,
    },
    "GET /api/storage/[id]/restore-files": { needs: [STORAGE.DOWNLOAD] },
    "POST /api/storage/[id]/restore-files": {
        download: { needs: [STORAGE.DOWNLOAD] },
        origin: { needs: [STORAGE.RESTORE] },
        storage: { needs: [STORAGE.RESTORE] },
        dryRun: { needs: [[STORAGE.DOWNLOAD, STORAGE.RESTORE]] },
        configBackup,
    },
    "POST /api/storage/[id]/verify": { backup: { needs: [STORAGE.READ] }, configBackup: hiddenConfigBackup },
    "POST /api/storage/[id]/verify-async": { backup: { needs: [STORAGE.READ] }, configBackup: hiddenConfigBackup },
    "GET /api/storage/explorer": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/backup": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/execution": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/plan": { needs: [STORAGE.READ] },
    "POST /api/storage/explorer/refresh": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/runs": { needs: [STORAGE.READ] },
    "GET /api/storage/public-download": { open: "a link that works once, whoever made it is checked again when it is used", also: { [STORAGE.DOWNLOAD]: "whoever made the link still has to hold it" } },
    "GET /api/storage/verify-copies": { needs: [STORAGE.READ] },
    "POST /api/storage/verify-copies": { backup: { needs: [STORAGE.READ] }, configBackup: hiddenConfigBackup },
    "storage/lock.ts lockBackup": { backup: { needs: [STORAGE.DELETE] }, configBackup },
};
