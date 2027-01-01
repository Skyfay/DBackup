import { PERMISSIONS } from "@/lib/auth/permissions";
import type { Area } from "./types";

const { API_KEYS, AUDIT, GROUPS, PLATFORM, PROFILE, TENANT_SETTINGS, USERS } = PERMISSIONS;

const ACCOUNTS = "an account belongs to no tenant, Platform > Users deletes it from everywhere";

export const people: Area = {
    "GET /api/api-keys": { needs: [API_KEYS.READ] },
    "GET /api/api-keys/[id]": { needs: [API_KEYS.READ] },
    "GET /api/audit": { needs: [AUDIT.READ] },
    "GET /api/audit/[id]": { needs: [AUDIT.READ] },
    "GET /api/audit/export": { needs: [AUDIT.READ] },
    "GET /api/audit/timeline": { needs: [AUDIT.READ] },
    "GET /api/groups": { needs: [GROUPS.READ], inAllTenants: [GROUPS.READ, PLATFORM.ACCOUNTS_READ], also: { [USERS.READ]: "adds the people of each group" } },
    "GET /api/groups/[id]": { needs: [GROUPS.READ], inAllTenants: [GROUPS.READ, PLATFORM.ACCOUNTS_READ] },
    "GET /api/users": { needs: [USERS.READ], inAllTenants: [USERS.READ, PLATFORM.ACCOUNTS_READ] },
    "GET /api/users/[id]": { needs: [[USERS.READ, PLATFORM.ACCOUNTS_READ]], inAllTenants: [PLATFORM.ACCOUNTS_READ] },
    "GET /api/users/platform-people": { needs: [USERS.READ] },
    "auth/api-key.ts bulkDeleteApiKeys": { needs: [API_KEYS.WRITE] },
    "auth/api-key.ts bulkToggleApiKeys": { needs: [API_KEYS.WRITE] },
    "auth/api-key.ts createApiKey": { needs: [API_KEYS.WRITE] },
    "auth/api-key.ts deleteApiKey": { needs: [API_KEYS.WRITE] },
    "auth/api-key.ts rotateApiKey": { needs: [API_KEYS.WRITE] },
    "auth/api-key.ts toggleApiKey": { needs: [API_KEYS.WRITE] },
    "auth/api-key.ts updateApiKey": { needs: [API_KEYS.WRITE] },
    "auth/group.ts bulkDeleteGroups": { needs: [GROUPS.WRITE] },
    "auth/group.ts createGroup": { needs: [GROUPS.WRITE] },
    "auth/group.ts deleteGroup": {
        empty: { needs: [GROUPS.WRITE] },
        withMembers: { needs: [GROUPS.WRITE, USERS.WRITE] },
    },
    "auth/group.ts moveUsersToGroup": { needs: [USERS.WRITE] },
    "auth/group.ts updateGroup": { needs: [GROUPS.WRITE] },
    "auth/user-security.ts resetUserTwoFactor": { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]] },
    "auth/user-security.ts revokeUserSession": { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]] },
    "auth/user-security.ts revokeUserSessions": { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]] },
    "auth/user-security.ts setUserPassword": { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]] },
    "auth/user.ts bulkDeleteUsers": {
        delete: { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]], hides: true, inAllTenants: [PLATFORM.ACCOUNTS_WRITE], writesInAllTenants: ACCOUNTS },
        permanent: { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE], TENANT_SETTINGS.WRITE], hides: true, inAllTenants: [PLATFORM.ACCOUNTS_WRITE, TENANT_SETTINGS.WRITE], writesInAllTenants: ACCOUNTS },
    },
    "auth/user.ts createUser": { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]] },
    "auth/user.ts deleteUser": {
        delete: { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]], hides: true, inAllTenants: [PLATFORM.ACCOUNTS_WRITE], writesInAllTenants: ACCOUNTS },
        permanent: { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE], TENANT_SETTINGS.WRITE], hides: true, inAllTenants: [PLATFORM.ACCOUNTS_WRITE, TENANT_SETTINGS.WRITE], writesInAllTenants: ACCOUNTS },
    },
    "auth/user.ts togglePasskeyTwoFactor": {
        other: { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]] },
        ownOn: { needs: [PROFILE.MANAGE_PASSKEYS, PROFILE.MANAGE_2FA] },
        ownOffUnused: { needs: [PROFILE.MANAGE_PASSKEYS] },
    },
    "auth/user.ts updateUser": {
        other: { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]] },
        ownName: { needs: [PROFILE.UPDATE_NAME] },
        ownEmail: { needs: [PROFILE.UPDATE_EMAIL] },
    },
    "auth/user.ts updateUserGroup": { needs: [USERS.WRITE] },
};
