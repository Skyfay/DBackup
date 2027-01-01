import { z } from "zod";

import { moment, object } from "../describe";

export const UserGroupRef = object({ id: z.string(), name: z.string() }).meta({ id: "UserGroupRef" });

export const UserTenantRole = object({ tenantId: z.string(), group: UserGroupRef }).meta({ id: "UserTenantRole" });

export const UserAgentInfo = object({
    browser: z.enum(["Chrome", "Brave", "Firefox", "Safari", "Edge", "Opera", "Vivaldi", "Arc", "Tor Browser", "Internet Explorer", "Unknown"]),
    os: z.enum(["Unknown", "Windows", "macOS", "Linux", "Android", "iOS", "Chrome OS"]),
    device: z.enum(["desktop", "mobile", "tablet"]),
}).meta({ id: "UserAgentInfo" });

export const UserSignIn = object({ at: moment(), agent: UserAgentInfo.nullable(), ip: z.string().nullable() }).meta({ id: "UserSignIn" });

export const UserRow = object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    image: z.string().nullable(),
    createdAt: moment(),
    group: UserGroupRef.nullable().describe("Their group in the tenant the list is for. Null in All tenants, where `tenants` says it per tenant."),
    tenants: z.array(UserTenantRole).optional().describe("In All tenants: every tenant the account works in with its group there. Absent inside a tenant."),
    superAdmin: z.boolean().describe("A platform admin, who sees every tenant. Only a platform admin changes their account."),
    platformGroup: UserGroupRef.nullish().describe("On the list of every account: the platform group, none for a platform admin or someone without one. Absent inside a tenant."),
    withPlatformGroup: z.boolean().optional().describe("Holds a platform group, which needs no group in a tenant to see something. Absent without one."),
    elsewhere: z.boolean().describe("Works in another tenant as well. Their account belongs to all of them, so only a platform admin changes it, while their group here stays the admins' of this tenant to change."),
    beyondReach: z.boolean().optional().describe("Works in a tenant the platform group of the viewer does not reach, so their right to manage the accounts of the platform does not change it. Only for someone of a platform group of some tenants."),
    groupBeyond: z.boolean().optional().describe("Holds, in one of its tenants, a group that may do more than the viewer may there, so the viewer changes neither the account nor how it signs in. Absent otherwise."),
    methods: z.array(object({
        kind: z.enum(["password", "passkey", "sso"]),
        count: z.int().optional(),
        providerId: z.string().optional(),
        name: z.string().optional(),
        adapterId: z.string().nullish(),
    })),
    secondFactor: z.enum(["none", "passkey", "sso", "app", "no-password"]),
    lastSignIn: UserSignIn.nullable(),
    sessions: z.int().describe("Sessions that have not run out."),
    apiKeys: z.int(),
    isYou: z.boolean().describe("The signed-in viewer."),
}).meta({ id: "UserRow" });

export const UsersGroup = object({
    id: z.string(),
    name: z.string(),
    tenantId: z.string().optional().describe("The tenant it belongs to, on the list of every account, where each tenant offers its own groups."),
    members: z.int().describe("Its members in the tenant the list is for."),
    permissions: z.array(z.string()),
    superAdmin: z.boolean().describe("The group with every permission (`fullAccess`)."),
}).meta({ id: "UsersGroup" });

export const UsersStats = object({
    users: z.int(),
    inGroup: z.int().describe("In a group of the tenant, or in All tenants in some tenant."),
    withoutGroup: z.array(z.string()).describe("Names, for the numbers above the list. In All tenants the accounts of no tenant."),
    passwordOnly: z.array(z.string()).describe("Users with a password and no second factor."),
    protected: z.int().describe("Users whose sign-in has more than a password."),
    signedIn: z.int().describe("Users who signed in within the last 30 days."),
    never: z.array(z.string()),
    sessions: z.int(),
    devices: z.int().describe("The browsers those sessions run in, one per user and kind of browser and system."),
}).meta({ id: "UsersStats" });

export const PasswordPolicy = object({
    level: z.enum(["custom", "basic", "standard", "strong"]),
    minLength: z.int().describe("From 8 to 128 characters."),
    upper: z.boolean(),
    lower: z.boolean(),
    digits: z.boolean(),
    special: z.int().describe("How many special characters it needs at least, 0 for none."),
    notName: z.boolean().describe("Neither the name nor the part of the email before the @ may stand in it."),
}).meta({ id: "PasswordPolicy" });

export const GroupMember = object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    image: z.string().nullable(),
    isYou: z.boolean(),
}).meta({ id: "GroupMember" });

export const GroupActor = object({ at: moment(), by: z.string().nullable() }).meta({ id: "GroupActor" });

export const GroupsStats = object({
    groups: z.int(),
    people: z.int(),
    inGroup: z.int(),
    withoutGroup: z.array(z.string()),
    canDelete: z.array(z.string()).describe("Names of the groups whose members may delete backups."),
    canReveal: z.array(z.string()).describe("Names of the groups whose members may reveal secrets."),
    empty: z.array(z.string()).describe("Names of the groups nobody is in."),
}).meta({ id: "GroupsStats" });

export const GroupPerson = object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    groupId: z.string().nullable().describe("Their group in the tenant the list is for."),
    superAdmin: z.boolean().describe("A platform admin, who sees every tenant."),
    isYou: z.boolean(),
}).meta({ id: "GroupPerson" });

export const TenantGroupTemplateRow = object({
    id: z.string(),
    name: z.string(),
    permissions: z.array(z.string()),
    allTenants: z.boolean().describe("Every tenant, the ones made later too."),
    tenantIds: z.array(z.string()).describe("The tenants it reaches while it does not reach every tenant."),
    groups: z.array(object({ tenantId: z.string(), groupId: z.string(), members: z.array(GroupMember) })).describe("Its group in each tenant it reaches, with who holds it there."),
    createdAt: moment(),
    made: GroupActor.nullable(),
    changed: GroupActor.nullable(),
}).meta({ id: "TenantGroupTemplateRow" });
