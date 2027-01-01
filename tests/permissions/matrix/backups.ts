import { PERMISSIONS } from "@/lib/auth/permissions";
import type { Area } from "./types";

const { STORAGE } = PERMISSIONS;

export const backups: Area = {
    "POST /api/storage/[id]/analyze": { needs: [[STORAGE.DOWNLOAD, STORAGE.RESTORE]] },
    "POST /api/storage/[id]/browse-archive": { needs: [[STORAGE.DOWNLOAD, STORAGE.RESTORE]] },
    "POST /api/storage/[id]/check-path": { needs: [STORAGE.RESTORE] },
    "GET /api/storage/[id]/download": { needs: [STORAGE.DOWNLOAD] },
    "POST /api/storage/[id]/download": { needs: [STORAGE.DOWNLOAD] },
    "GET /api/storage/[id]/download-url": { needs: [STORAGE.DOWNLOAD] },
    "POST /api/storage/[id]/download-url": { needs: [STORAGE.DOWNLOAD] },
    "GET /api/storage/[id]/files": { needs: [STORAGE.READ] },
    "DELETE /api/storage/[id]/files": { needs: [STORAGE.DELETE] },
    "POST /api/storage/[id]/files/bulk": { needs: [STORAGE.DELETE] },
    "GET /api/storage/[id]/history": { needs: [STORAGE.READ] },
    "POST /api/storage/[id]/restore": { needs: [STORAGE.RESTORE] },
    "GET /api/storage/[id]/restore-files": { needs: [STORAGE.DOWNLOAD] },
    "POST /api/storage/[id]/restore-files": {
        download: { needs: [STORAGE.DOWNLOAD] },
        origin: { needs: [STORAGE.RESTORE] },
        storage: { needs: [STORAGE.RESTORE] },
        dryRun: { needs: [[STORAGE.DOWNLOAD, STORAGE.RESTORE]] },
    },
    "POST /api/storage/[id]/verify": { needs: [STORAGE.READ] },
    "POST /api/storage/[id]/verify-async": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/backup": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/execution": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/plan": { needs: [STORAGE.READ] },
    "POST /api/storage/explorer/refresh": { needs: [STORAGE.READ] },
    "GET /api/storage/explorer/runs": { needs: [STORAGE.READ] },
    "GET /api/storage/public-download": { open: "a link that works once, whoever made it is checked again when it is used", also: { [STORAGE.DOWNLOAD]: "whoever made the link still has to hold it" } },
    "GET /api/storage/verify-copies": { needs: [STORAGE.READ] },
    "POST /api/storage/verify-copies": { needs: [STORAGE.READ] },
    "storage/lock.ts lockBackup": { needs: [STORAGE.DELETE] },
};
