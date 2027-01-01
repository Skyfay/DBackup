import { sharedToken } from "./tokens";
import type { Inputs } from "./types";

const call = (...args: unknown[]) => ({ args: () => args });
const id = { id: "free-source" };
const share = { allTenants: false, tenantIds: ["globex"], encryptedOnly: false, ownRecipients: true };
/** A backup of the database Globex gives to Acme. */
const given = { sourceId: "globex-source", databaseName: "crm" };
const backup = { ...given, backupId: "a".repeat(32) };
// A channel takes one test a minute, so each of the two who get in has its own.
const NO_BACKUP = "the shared database has no backup in this test, the right is checked before it is looked up";

export const sharing: Inputs = {
    "PUT /api/adapters/[id]/database-assignments": { params: id, body: { assignments: [{ database: "blog", tenantId: "globex" }] } },
    "POST /api/adapters/[id]/database-assignments/rules": { params: id, body: { pattern: "blog_*", tenantId: "globex" } },
    "DELETE /api/adapters/[id]/database-assignments/rules/[ruleId]": { params: { id: "acme-source", ruleId: "rule" } },
    "GET /api/adapters/[id]/share": { params: { id: "shared-storage" } },
    "PUT /api/adapters/[id]/share": { params: { id: "shared-storage" }, body: { ...share, confirmed: true } },
    "GET /api/shared/download": { query: (who) => ({ token: sharedToken(who) }) },
    "tenant/connection-share.ts deleteSharedBackups": call("shared-storage", "globex"),
    "tenant/connection-share.ts getConnectionShare": call("shared-storage"),
    "tenant/connection-share.ts previewShareLoss": call("shared-storage", { allTenants: false, tenantIds: [] }),
    "tenant/connection-share.ts saveConnectionShare": call("shared-storage", { ...share, encryptedOnly: true }, true),
    "tenant/connection-share.ts setChannelRecipients": call("globex-mail", ["ops@acme.example"]),
    "tenant/connection-share.ts stopSharingWith": call("shared-storage", "globex", true),
    "tenant/connection-share.ts testChannelRecipients": { args: ({ userId }) => [userId === "root" ? "globex-second-mail" : "globex-mail"] },
    "tenant/database-assignments.ts addAssignmentRule": call("acme-source", { pattern: "blog_*", tenantId: "globex" }),
    "tenant/database-assignments.ts assignDatabases": call("acme-source", [{ databaseName: "blog", tenantId: "globex" }]),
    "tenant/database-assignments.ts getCustomerDatabases": call("acme-source", ["shop"]),
    "tenant/database-assignments.ts getMoveTargets": call("acme-source"),
    "tenant/database-assignments.ts getServerCustomers": call("acme-source"),
    "tenant/database-assignments.ts getSourceAssignments": call("acme-source"),
    "tenant/database-assignments.ts moveSharedDatabase": call("acme-source", { databaseName: "shop", toSourceId: "free-source" }),
    "tenant/database-assignments.ts removeAssignmentRule": call("acme-source", "rule"),
    "tenant/database-assignments.ts setDatabaseOnDemand": call("acme-source", "shop", 3),
    "tenant/database-assignments.ts setRuleOnDemand": call("acme-source", "rule", 3),
    "tenant/shared-databases.ts backUpSharedDatabase": call(given),
    "tenant/shared-databases.ts downloadSharedBackup": { ...call(backup), stopsEarly: NO_BACKUP },
    "tenant/shared-databases.ts getSharedBackupRun": call("acme-request"),
    "tenant/shared-databases.ts restoreSharedDatabase": { ...call(backup), stopsEarly: NO_BACKUP },
};
