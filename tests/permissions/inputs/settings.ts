import { SYSTEM_TASKS } from "@/services/system/system-task-definitions";
import { PROVIDER } from "../extras";
import { TRASH } from "../extras-trash";
import { databaseToken } from "./tokens";
import type { ActionInput, Inputs, Who } from "./types";

const call = (...args: unknown[]) => ({ args: () => args });
const TASK = SYSTEM_TASKS.OPTIMIZE_DATABASE;
const CONFIG_BACKUP = SYSTEM_TASKS.CONFIG_BACKUP;

const provider = { name: "Company", clientId: "client", adapterConfig: PROVIDER };

/** An input for each kind of record in Recently deleted. */
const ofTrash = (args: (name: string, who: Who) => unknown[]) => Object.fromEntries(Object.keys(TRASH).map((name): [string, ActionInput] => [name, { args: (who) => args(name, who) }]));

/** A file that is no configuration backup, which the route finds out only by reading it. */
function backupForm(): FormData {
    const form = new FormData();
    form.append("backupFile", new File(["{}"], "config.json"));
    return form;
}

/** Two files that hold no certificate. A real pair would put a private key into the repository. */
function certificateForm(): FormData {
    const form = new FormData();
    for (const field of ["certificate", "privateKey"]) form.append(field, new File(["nothing"], `${field}.pem`));
    return form;
}

const limit = { points: 100, duration: 60 };

export const settings: Inputs = {
    "POST /api/settings/config-backup/restore": { body: backupForm(), stopsEarly: "the platform admin is checked before the file, which is none of DBackup in this test" },
    "POST /api/settings/config-backup/restore/apply": { body: { token: "unknown" }, stopsEarly: "the platform admin is checked before the token, which only a checked backup gives" },
    "POST /api/settings/config-backup/restore/destination": { worksIn: "default", body: { destinationId: "home-storage", file: "config/config_backup.json" } },
    "GET /api/settings/database/download": { query: (who) => ({ token: databaseToken(who) }) },
    "POST /api/settings/system-tasks": { task: { body: { taskId: TASK } }, configBackup: { body: { taskId: CONFIG_BACKUP } } },
    "PUT /api/settings/system-tasks": { task: { body: { taskId: TASK, enabled: true } }, configBackup: { body: { taskId: CONFIG_BACKUP, enabled: true } } },
    "POST /api/setup/restore": { body: backupForm() },
    "POST /api/setup/restore/apply": { body: { token: "unknown" } },
    "auth/oidc.ts checkSsoConnection": call({ adapterId: "generic", adapterConfig: provider.adapterConfig }),
    "auth/oidc.ts createSsoProvider": call({ ...provider, adapterId: "generic", providerId: "another", clientSecret: "test" }),
    "auth/oidc.ts deleteSsoProvider": call("provider"),
    "auth/oidc.ts toggleSsoProvider": call("provider", false),
    "auth/oidc.ts updateSsoProvider": call({ ...provider, id: "provider" }),
    "backup/config-backup-settings.ts saveConfigBackupSettingsAction": {
        worksIn: "default",
        args: () => [{ enabled: false, storageId: "home-storage", profileId: "home-key", schedule: "0 3 * * *", includeStatistics: false, retention: 5 }],
    },
    "backup/config-management.ts restoreFromStorageAction": { worksIn: "default", args: () => ["home-storage", "config/config_backup.json"] },
    "settings/certificate.ts uploadCertificate": { args: () => [certificateForm()], stopsEarly: "the right is checked before the files, which hold no certificate in this test" },
    "settings/data-retention.ts saveDataRetentionAction": call({ "auditLog": 90 }),
    "settings/notification-settings.ts saveDefaultChannelsAction": { worksIn: "default", args: () => [["home-mail"]] },
    "settings/notification-settings.ts saveNotificationEventsAction": { worksIn: "default", args: () => [["user_login"], { enabled: true }] },
    "settings/notification-settings.ts sendTestNotificationAction": { worksIn: "default", args: () => ["user_login"] },
    "settings/privacy-settings.ts savePrivacySettingsAction": call({ includeActorInMetadata: true }),
    "settings/rate-limit-settings.ts updateRateLimitSettings": call({ auth: limit, api: limit, mutation: limit }),
    "settings/settings.ts saveGeneralSettingsAction": call({
        instanceName: "Probe", timezone: "UTC", maxConcurrentJobs: 2, stuckTimeoutMinutes: 60, maxRunMinutes: 0, checkForUpdates: false, showQuickSetup: false,
        healthyCheckMinutes: 5, healthCheckSpread: false, healthCheckWindowStart: 0, healthCheckWindowEnd: 59,
    }),
    "settings/settings.ts savePasswordSettingsAction": call({ level: "custom", minLength: 12, upper: true, lower: true, digits: true, special: 1, notName: true }),
    "settings/settings.ts saveSignInSettingsAction": call({ sessionDuration: 604800, passkeyLogin: true, loginLook: "logos" }),
    "settings/system-tasks.ts runSystemTaskAction": { task: call(TASK), configBackup: call(CONFIG_BACKUP) },
    "settings/system-tasks.ts saveSystemTaskAction": { task: call(TASK, { enabled: true }), configBackup: call(CONFIG_BACKUP, { enabled: false }) },
    "settings/trash.ts purgeDeletedAction": ofTrash((name) => [[`acme-trash-${name}`]]),
    "settings/trash.ts restoreDeletedAction": ofTrash((name) => [[`acme-trash-${name}`]]),
    "settings/trash.ts undoDeleteAction": ofTrash((name, { userId }) => [TRASH[name].kind, [`${userId}-gone-${name}`]]),
};
