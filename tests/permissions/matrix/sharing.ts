import { PERMISSIONS } from "@/lib/auth/permissions";
import { CUSTOMER_NAMES, explain } from "./reasons";
import type { Area } from "./types";

const { JOBS, NOTIFICATIONS, PLATFORM, SOURCES, STORAGE } = PERMISSIONS;

export const sharing: Area = {
    "GET /api/adapters/[id]/database-assignments": { needs: [[PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE]] },
    "PUT /api/adapters/[id]/database-assignments": { needs: [PLATFORM.SHARING_WRITE] },
    "GET /api/adapters/[id]/database-assignments/rules": { needs: [[PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE]] },
    "POST /api/adapters/[id]/database-assignments/rules": { needs: [PLATFORM.SHARING_WRITE] },
    "DELETE /api/adapters/[id]/database-assignments/rules/[ruleId]": { needs: [PLATFORM.SHARING_WRITE] },
    "GET /api/adapters/[id]/share": { needs: [[PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE]] },
    "PUT /api/adapters/[id]/share": { needs: [PLATFORM.SHARING_WRITE] },
    // A key with the right passes the check, but the token of the query is made for a session only, so it never gets a file.
    "GET /api/shared/download": { needs: [STORAGE.DOWNLOAD] },
    "tenant/connection-share.ts deleteSharedBackups": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/connection-share.ts getConnectionShare": { needs: [[PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE]] },
    "tenant/connection-share.ts previewShareLoss": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/connection-share.ts saveConnectionShare": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/connection-share.ts setChannelRecipients": { needs: [NOTIFICATIONS.WRITE] },
    "tenant/connection-share.ts stopSharingWith": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/connection-share.ts testChannelRecipients": { needs: [NOTIFICATIONS.WRITE] },
    "tenant/database-assignments.ts addAssignmentRule": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/database-assignments.ts assignDatabases": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/database-assignments.ts getCustomerDatabases": { needs: [STORAGE.RESTORE], also: explain(CUSTOMER_NAMES, PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE) },
    "tenant/database-assignments.ts getMoveTargets": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/database-assignments.ts getServerCustomers": { needs: [SOURCES.WRITE], also: explain(CUSTOMER_NAMES, PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE) },
    "tenant/database-assignments.ts getSourceAssignments": { needs: [[PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE]] },
    "tenant/database-assignments.ts moveSharedDatabase": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/database-assignments.ts removeAssignmentRule": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/database-assignments.ts setDatabaseOnDemand": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/database-assignments.ts setRuleOnDemand": { needs: [PLATFORM.SHARING_WRITE] },
    "tenant/shared-databases.ts backUpSharedDatabase": { needs: [JOBS.EXECUTE] },
    "tenant/shared-databases.ts downloadSharedBackup": { needs: [STORAGE.DOWNLOAD] },
    "tenant/shared-databases.ts getSharedBackupRun": { needs: [STORAGE.READ] },
    "tenant/shared-databases.ts getSharedOverview": { needs: [STORAGE.READ] },
    "tenant/shared-databases.ts restoreSharedDatabase": { needs: [STORAGE.RESTORE] },
};
