/**
 * The actions of the pages by their address, like `auth/user`. Every exported function of a file
 * here is one, and `src/client/actions` has its counterpart in the browser.
 */

import * as adapterSshHostKey from "./adapter/ssh-host-key";
import * as authApiKey from "./auth/api-key";
import * as authGroup from "./auth/group";
import * as authOidc from "./auth/oidc";
import * as authPlatformGroup from "./auth/platform-group";
import * as authProfile from "./auth/profile";
import * as authSsoConnections from "./auth/sso-connections";
import * as authTablePreferences from "./auth/table-preferences";
import * as authTenantGroupTemplate from "./auth/tenant-group-template";
import * as authUser from "./auth/user";
import * as authUserSecurity from "./auth/user-security";
import * as backupConfigBackupSettings from "./backup/config-backup-settings";
import * as backupConfigManagement from "./backup/config-management";
import * as backupEncryption from "./backup/encryption";
import * as settingsCertificate from "./settings/certificate";
import * as settingsDataRetention from "./settings/data-retention";
import * as settingsDatabase from "./settings/database";
import * as settingsNotificationSettings from "./settings/notification-settings";
import * as settingsPrivacySettings from "./settings/privacy-settings";
import * as settingsRateLimitSettings from "./settings/rate-limit-settings";
import * as settingsSettings from "./settings/settings";
import * as settingsSystemTasks from "./settings/system-tasks";
import * as settingsTrash from "./settings/trash";
import * as storageLock from "./storage/lock";
import * as storageStorageAlerts from "./storage/storage-alerts";
import * as templates from "./templates";
import * as templatesBulk from "./templates-bulk";
import * as templatesRetention from "./templates-retention";
import * as tenantConnectionShare from "./tenant/connection-share";
import * as tenantDatabaseAssignments from "./tenant/database-assignments";
import * as tenantInvitation from "./tenant/invitation";
import * as tenantMembers from "./tenant/members";
import * as tenantSharedDatabases from "./tenant/shared-databases";
import * as tenantTenant from "./tenant/tenant";
import * as tenantTenantOnDemand from "./tenant/tenant-on-demand";
import * as tenantTenantSettings from "./tenant/tenant-settings";

export const ACTION_MODULES = {
    "adapter/ssh-host-key": adapterSshHostKey,
    "auth/api-key": authApiKey,
    "auth/group": authGroup,
    "auth/oidc": authOidc,
    "auth/platform-group": authPlatformGroup,
    "auth/profile": authProfile,
    "auth/sso-connections": authSsoConnections,
    "auth/table-preferences": authTablePreferences,
    "auth/tenant-group-template": authTenantGroupTemplate,
    "auth/user": authUser,
    "auth/user-security": authUserSecurity,
    "backup/config-backup-settings": backupConfigBackupSettings,
    "backup/config-management": backupConfigManagement,
    "backup/encryption": backupEncryption,
    "settings/certificate": settingsCertificate,
    "settings/data-retention": settingsDataRetention,
    "settings/database": settingsDatabase,
    "settings/notification-settings": settingsNotificationSettings,
    "settings/privacy-settings": settingsPrivacySettings,
    "settings/rate-limit-settings": settingsRateLimitSettings,
    "settings/settings": settingsSettings,
    "settings/system-tasks": settingsSystemTasks,
    "settings/trash": settingsTrash,
    "storage/lock": storageLock,
    "storage/storage-alerts": storageStorageAlerts,
    "templates": templates,
    "templates-bulk": templatesBulk,
    "templates-retention": templatesRetention,
    "tenant/connection-share": tenantConnectionShare,
    "tenant/database-assignments": tenantDatabaseAssignments,
    "tenant/invitation": tenantInvitation,
    "tenant/members": tenantMembers,
    "tenant/shared-databases": tenantSharedDatabases,
    "tenant/tenant": tenantTenant,
    "tenant/tenant-on-demand": tenantTenantOnDemand,
    "tenant/tenant-settings": tenantTenantSettings,
};
