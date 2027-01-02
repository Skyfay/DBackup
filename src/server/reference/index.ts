/** Every route the API reference describes, in the order of the document. */

import type { RouteNote } from "./describe";
import { backupDownloadsNotes } from "./backup-downloads";
import { backupFilesNotes } from "./backup-files";
import { backupsNotes } from "./backups";
import { cloudDrivesNotes } from "./cloud-drives";
import { connectionFormsNotes } from "./connection-forms";
import { connectionReadsNotes } from "./connection-reads";
import { connectionSharingNotes } from "./connection-sharing";
import { connectionsNotes } from "./connections";
import { credentialsNotes } from "./credentials";
import { dashboardNotes } from "./dashboard";
import { databaseBrowserNotes } from "./database-browser";
import { databasesNotes } from "./databases";
import { downloadLinksNotes } from "./download-links";
import { executionsNotes } from "./executions";
import { generalNotes } from "./general";
import { healthNotes } from "./health";
import { historyNotes } from "./history";
import { jobRunsNotes } from "./job-runs";
import { jobsNotes } from "./jobs";
import { notificationLogsNotes } from "./notification-logs";
import { peopleNotes } from "./people";
import { picturesNotes } from "./pictures";
import { platformNotes } from "./platform";
import { restoresNotes } from "./restores";
import { settingsNotes } from "./settings";
import { sshTestNotes } from "./ssh-test";
import { tenantPeopleNotes } from "./tenant-people";
import { tenantsNotes } from "./tenants";
import { vaultNotes } from "./vault";

export const ROUTE_NOTES: Readonly<Record<string, RouteNote>> = {
    ...jobsNotes,
    ...jobRunsNotes,
    ...executionsNotes,
    ...historyNotes,
    ...notificationLogsNotes,
    ...dashboardNotes,
    ...generalNotes,
    ...databasesNotes,
    ...connectionFormsNotes,
    ...connectionsNotes,
    ...connectionReadsNotes,
    ...connectionSharingNotes,
    ...databaseBrowserNotes,
    ...sshTestNotes,
    ...backupsNotes,
    ...backupFilesNotes,
    ...backupDownloadsNotes,
    ...downloadLinksNotes,
    ...restoresNotes,
    ...vaultNotes,
    ...credentialsNotes,
    ...cloudDrivesNotes,
    ...settingsNotes,
    ...picturesNotes,
    ...tenantsNotes,
    ...tenantPeopleNotes,
    ...peopleNotes,
    ...platformNotes,
    ...healthNotes,
};
