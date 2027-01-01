import { PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { PLATFORM_ADMIN_ANYWAY, explain } from "./reasons";
import type { Area, RightsRow } from "./types";

const { CREDENTIALS, JOBS, PLATFORM, SETTINGS, SOURCES, TENANT_SETTINGS, USERS, VAULT } = PERMISSIONS;

const SETTINGS_FIRST = explain(PLATFORM_ADMIN_ANYWAY, SETTINGS.WRITE);
const SIGN_IN_FIRST = explain(PLATFORM_ADMIN_ANYWAY, PLATFORM.SIGN_IN_WRITE);
const ACCOUNTS = explain("decides with which email one comes back", PLATFORM.ACCOUNTS_WRITE);

/** One case for each kind of record in Recently deleted, whose own right is asked too. */
const ofKinds = (...more: Permission[]) => {
    const kind = (right: Permission): RightsRow => ({ needs: [...more, right], hides: true });
    return { job: kind(JOBS.WRITE), key: kind(VAULT.WRITE), credential: kind(CREDENTIALS.DELETE), connection: kind(SOURCES.WRITE) };
};

export const settings: Area = {
    "GET /api/health": { open: "Docker asks without a sign-in, it says only whether the app runs" },
    "POST /api/settings/config-backup/restore": { platformAdmin: true, also: SETTINGS_FIRST },
    "POST /api/settings/config-backup/restore/apply": { platformAdmin: true, also: SETTINGS_FIRST },
    "POST /api/settings/config-backup/restore/destination": { platformAdmin: true, also: SETTINGS_FIRST },
    "GET /api/settings/database/download": { platformAdmin: true },
    "POST /api/settings/database/download": { platformAdmin: true },
    "GET /api/settings/system-tasks": { needs: [SETTINGS.READ], apiKey: "home" },
    "POST /api/settings/system-tasks": {
        task: { needs: [SETTINGS.WRITE], apiKey: "home" },
        configBackup: { platformAdmin: true },
    },
    "PUT /api/settings/system-tasks": {
        task: { needs: [SETTINGS.WRITE], apiKey: "home" },
        configBackup: { platformAdmin: true },
    },
    "POST /api/setup/restore": { closed: "only a new DBackup without an account takes it, here one exists" },
    "POST /api/setup/restore/apply": { closed: "only a new DBackup without an account takes it, here one exists" },
    "GET /api/sso-providers": { needs: [[SETTINGS.READ, PLATFORM.SIGN_IN_READ]], apiKey: false },
    "GET /api/system/timezone": { self: "one setting every page with a schedule shows" },
    "auth/oidc.ts checkSsoConnection": { platformAdmin: true, also: SIGN_IN_FIRST },
    "auth/oidc.ts createSsoProvider": { platformAdmin: true, also: SIGN_IN_FIRST },
    "auth/oidc.ts deleteSsoProvider": { platformAdmin: true, also: SIGN_IN_FIRST },
    "auth/oidc.ts toggleSsoProvider": { platformAdmin: true, also: SIGN_IN_FIRST },
    "auth/oidc.ts updateSsoProvider": { platformAdmin: true, also: SIGN_IN_FIRST },
    "backup/config-backup-settings.ts saveConfigBackupSettingsAction": { platformAdmin: true, also: SETTINGS_FIRST },
    "backup/config-management.ts restoreFromStorageAction": { platformAdmin: true, also: SETTINGS_FIRST, writesInAllTenants: "the configuration of every tenant comes back" },
    "settings/certificate.ts regenerateCertificate": { needs: [SETTINGS.WRITE] },
    "settings/certificate.ts uploadCertificate": { needs: [SETTINGS.WRITE] },
    "settings/data-retention.ts saveDataRetentionAction": { needs: [SETTINGS.WRITE] },
    "settings/database.ts vacuumDatabaseAction": { needs: [SETTINGS.WRITE] },
    "settings/notification-settings.ts saveDefaultChannelsAction": { needs: [SETTINGS.WRITE] },
    "settings/notification-settings.ts saveNotificationEventsAction": { needs: [SETTINGS.WRITE] },
    "settings/notification-settings.ts sendTestNotificationAction": { needs: [SETTINGS.WRITE], writesInAllTenants: "a message of the platform goes out through the channels of the home tenant, whose log keeps it" },
    "settings/privacy-settings.ts savePrivacySettingsAction": { needs: [SETTINGS.WRITE] },
    "settings/rate-limit-settings.ts updateRateLimitSettings": { needs: [SETTINGS.WRITE] },
    "settings/settings.ts saveGeneralSettingsAction": { needs: [SETTINGS.WRITE] },
    "settings/settings.ts savePasswordSettingsAction": { needs: [SETTINGS.WRITE] },
    "settings/settings.ts saveSignInSettingsAction": { needs: [SETTINGS.WRITE] },
    "settings/system-tasks.ts runSystemTaskAction": {
        task: { needs: [SETTINGS.WRITE] },
        configBackup: { platformAdmin: true },
    },
    "settings/system-tasks.ts saveSystemTaskAction": {
        task: { needs: [SETTINGS.WRITE] },
        configBackup: { platformAdmin: true },
    },
    "settings/trash.ts purgeDeletedAction": { ...ofKinds(TENANT_SETTINGS.WRITE), account: { needs: [TENANT_SETTINGS.WRITE, USERS.WRITE], hides: true } },
    "settings/trash.ts restoreDeletedAction": { ...ofKinds(TENANT_SETTINGS.WRITE), account: { needs: [TENANT_SETTINGS.WRITE, USERS.WRITE], hides: true, also: ACCOUNTS } },
    "settings/trash.ts undoDeleteAction": {
        ...ofKinds(),
        account: { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]], hides: true, inAllTenants: [PLATFORM.ACCOUNTS_WRITE], writesInAllTenants: "an account belongs to no tenant, so it comes back from everywhere" },
    },
};
