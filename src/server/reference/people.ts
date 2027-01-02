import { z } from "zod";

import { found, moment, object, type RouteNotes } from "./describe";
import { GroupActor, GroupMember, GroupPerson, GroupsStats, PasswordPolicy, TenantGroupTemplateRow, UserRow, UsersGroup, UsersStats } from "./schemas/people";

export const peopleNotes = {
    "GET /users": {
        tag: "Users & Groups",
        id: "listUsers",
        title: "List Users",
        text: `
            The Users tab: every person of the tenant of the request with how they sign in, their group
            and their sessions, never a password hash or a token. In All tenants, a session only, every
            account of the instance with its group in each tenant.

            \`viewerPlatformAdmin\` replaced \`viewerSuperAdmin\` of earlier versions. \`superAdmin\` of a user
            marks a platform admin, of a group the group with every permission of its tenant.
        `,
        answers: {
            200: { text: "The people and their groups", schema: found(object({
                users: z.array(UserRow),
                groups: z.array(UsersGroup),
                stats: UsersStats,
                viewerPlatformAdmin: z.boolean().describe("The caller is a platform admin, who may give every group and change every account"),
                homeTenant: z.boolean().describe("The request acts in the home tenant, the only one where an account may stay without a group"),
                allTenants: z.boolean().describe("Every account of the instance once, for Users & Groups of the Platform. Each row names its tenants with the group in each, and none has a group of its own. The groups are the ones of every tenant, each with its tenant."),
                passwordPolicy: PasswordPolicy.describe("The rules of Settings > Passwords, which Generate and the ticks under a new password follow."),
                managedTenants: z.array(z.string()).nullish().describe("On the list of every account, the tenants whose members the viewer looks after, those their platform group reaches. Null or left out for every tenant, like for a platform admin."),
                givableGroups: z.array(z.string()).nullish().describe("On the list of every account, the groups the viewer may give and take, each in its tenant: those of a tenant they look after that may do no more than they may there. Null or left out for every group, like for a platform admin."),
                newUserTenants: z.array(z.string()).nullish().describe("On the list of every account, the tenants New user may make an account in: those the viewer's right to manage the accounts of the platform reaches, and those where they may manage the users. Null or left out for every tenant, like for a platform admin."),
                newUserGroups: z.array(z.string()).nullish().describe("On the list of every account, the groups New user may give, each in its tenant: those of a tenant of `newUserTenants` that may do no more than the viewer may there. Null or left out for every group, like for a platform admin."),
            })) },
        },
    },

    "GET /users/platform-people": {
        tag: "Users & Groups",
        id: "listPlatformPeople",
        title: "People of the Platform",
        text: `
            The people who open the tenant of the request through the platform without being members
            there: the platform admins and the members of each platform group that reaches it, with what
            they may do there in one line. Empty while the instance has one tenant.
        `,
        answers: {
            200: { text: "The platform admins and the platform groups that reach the tenant, only those with someone in them", schema: found(object({
                home: z.string().describe("The name of the home tenant, whose people they are"),
                groups: z.array(object({
                    id: z.string(),
                    name: z.string(),
                    builtIn: z.boolean().describe("Platform admin, which holds every right"),
                    line: z.string().describe("What its members may do in the tenant"),
                    members: z.array(object({ id: z.string(), name: z.string(), email: z.string(), image: z.string().nullable() })),
                })).describe("Platform admin first, then the groups by name, only those with someone in them."),
            })) },
        },
    },

    "GET /groups": {
        tag: "Users & Groups",
        id: "listGroups",
        title: "List Groups",
        text: `
            The Groups tab: every group of the tenant of the request with its permissions and members,
            and the people outside the groups for a caller with \`users:read\`. In All tenants, a session
            only, the groups of every tenant, read only, which also takes \`platform-accounts:read\`.

            \`viewerPlatformAdmin\` replaced \`viewerSuperAdmin\` of earlier versions. \`superAdmin\` of a group
            marks the group with every permission of its tenant.
        `,
        answers: {
            200: { text: "The groups of the tenant", schema: found(object({
                groups: z.array(object({
                    id: z.string(),
                    name: z.string(),
                    superAdmin: z.boolean().describe("The group with every permission, which nobody edits or deletes"),
                    fromPlatform: z.boolean().describe("A group the platform gives the tenant, which only the platform changes"),
                    permissions: z.array(z.string()),
                    members: z.array(GroupMember).describe("Its members, who hold it in its tenant."),
                    tenantId: z.string().optional().describe("The tenant it belongs to, on the list of every tenant of the Platform. Absent inside a tenant."),
                    createdAt: moment(),
                    made: GroupActor.nullable(),
                    changed: GroupActor.nullable(),
                })),
                stats: GroupsStats,
                people: z.array(GroupPerson).nullable().describe("The people of the tenant, null without `users:read`"),
                viewerPlatformAdmin: z.boolean().describe("The caller is a platform admin, who may give every group"),
                allTenants: z.boolean().describe("The groups of every tenant, read only, for Users & Groups of the Platform. A group is changed in its tenant."),
                templates: z.array(TenantGroupTemplateRow).optional().describe("The groups the platform makes for tenants, on Users & Groups of the Platform only."),
            })) },
        },
    },
} satisfies RouteNotes;
