import type { Inputs } from "./types";

/** A password every level of Settings > Passwords takes. */
export const PASSWORD = "Correct-Horse-9!";

const call = (...args: unknown[]) => ({ args: () => args });
const key = { name: "Newcomer", permissions: ["api-keys:write"], expiresAt: null };
const group = { name: "Newcomer", permissions: [] };

export const people: Inputs = {
    "GET /api/audit/timeline": { query: { start: "2026-11-01", end: "2026-11-30" } },
    "auth/api-key.ts bulkDeleteApiKeys": call(["acme-apikey"]),
    "auth/api-key.ts bulkToggleApiKeys": call(["acme-apikey"], false),
    "auth/api-key.ts createApiKey": call(key),
    "auth/api-key.ts deleteApiKey": call("acme-apikey"),
    "auth/api-key.ts rotateApiKey": { args: ({ userId }) => [`${userId}-key`] },
    "auth/api-key.ts toggleApiKey": call("acme-apikey", false),
    "auth/api-key.ts updateApiKey": { args: ({ userId }) => [`${userId}-key`, key] },
    "auth/group.ts bulkDeleteGroups": call(["acme-group"]),
    "auth/group.ts createGroup": call(group),
    "auth/group.ts deleteGroup": { empty: call("acme-group"), withMembers: call("free-group", "acme-group") },
    "auth/group.ts moveUsersToGroup": call(["member"], "acme-group"),
    "auth/group.ts updateGroup": call("acme-group", group),
    "auth/user-security.ts resetUserTwoFactor": call("member"),
    "auth/user-security.ts revokeUserSession": call("member", "member-session"),
    "auth/user-security.ts revokeUserSessions": call("member"),
    "auth/user-security.ts setUserPassword": call("member", { password: PASSWORD, signOut: false }),
    "auth/user.ts bulkDeleteUsers": { delete: call(["member"]), permanent: call(["member"], { permanently: true }) },
    "auth/user.ts createUser": call({ name: "Probe", email: "new@acme.example", password: PASSWORD, groupId: "acme-group" }),
    "auth/user.ts deleteUser": { delete: call("member"), permanent: call("member", { permanently: true }) },
    "auth/user.ts togglePasskeyTwoFactor": {
        other: call("member", false),
        ownOn: { args: ({ userId }) => [userId, true] },
        ownOffUnused: { args: ({ userId }) => [userId, false], stopsEarly: "the rights are checked before the password, which the two who call do not have in this test" },
    },
    "auth/user.ts updateUser": {
        other: call("member", { name: "Another name" }),
        ownName: { args: ({ userId }) => [userId, { name: "Another name" }] },
        ownEmail: { args: ({ userId }) => [userId, { email: "another@acme.example" }] },
    },
    "auth/user.ts updateUserGroup": call("member", "acme-group"),
};
