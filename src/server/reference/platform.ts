import { z } from "zod";

import { found, moment, object, type RouteNotes } from "./describe";
import { GroupActor, GroupMember, GroupPerson, GroupsStats, PasswordPolicy, TenantGroupTemplateRow, UserRow, UsersGroup, UsersStats } from "./schemas/people";
import { SsoTenant } from "./schemas/platform";

export const platformNotes = {
    "GET /sso-providers": {
        tag: "Users & Groups",
        id: "listSsoProviders",
        title: "List Sign-in Providers",
        text: `
            The sign-in providers with who is linked through each, never the client secret. For a
            signed-in person only: an API key gets \`403\`, whatever its permissions.
        `,
        answers: {
            200: { text: "The providers the caller sees", schema: found(object({
                providers: z.array(object({
                    id: z.string(),
                    providerId: z.string().describe("Part of the callback URL, so it never changes once saved."),
                    name: z.string(),
                    adapterId: z.string(),
                    enabled: z.boolean(),
                    host: z.string().nullable().describe("Where people sign in, the host of the provider."),
                    hostDetail: z.string().nullable().describe("What the provider type adds to the host, like \"realm test\"."),
                    domain: z.string().nullable().describe("An email of this domain goes straight to the provider from the login page."),
                    tenant: SsoTenant.nullable().describe("The tenant that brings it, null for one of the platform. A provider of the platform is a button on the login page, one of a tenant is reached by the domain of an email only."),
                    landsIn: SsoTenant.describe("Where the people it adds land: its tenant, the home tenant for one of the platform."),
                    clientId: z.string().nullable(),
                    config: z.record(z.string(), z.string()).describe("The fields of the provider type as saved, for Edit. Never a field that is a password."),
                    endpoints: object({
                        issuer: z.string().nullable(),
                        authorization: z.string().nullable(),
                        token: z.string().nullable(),
                        userInfo: z.string().nullable(),
                        jwks: z.string().nullable(),
                    }),
                    allowProvisioning: z.boolean().describe("Adds someone on their first sign-in."),
                    group: object({ id: z.string(), name: z.string() }).nullable().describe("The group new people start in, a group of the tenant they land in."),
                    linked: z.array(object({
                        id: z.string(),
                        name: z.string(),
                        email: z.string(),
                        image: z.string().nullable(),
                        lastSignInAt: moment().nullable().describe("When they last signed in through this provider, since each sign-in writes the link again."),
                        otherWays: z.array(z.string()).describe("How else they sign in right now, like \"a password\" or \"Pocket ID\". Empty when this provider is their only way in."),
                    })),
                    lastSignIn: object({ at: moment(), name: z.string() }).nullable(),
                    createdAt: moment(),
                    updatedAt: moment(),
                })),
                stats: object({
                    providers: z.int(),
                    enabled: z.int(),
                    disabled: z.array(z.string()).describe("Names of the disabled providers."),
                    linked: z.int().describe("Everyone linked through a provider, each counted once."),
                    linkedBy: z.array(object({ name: z.string(), count: z.int() })).describe("How many each provider links, for the line under the number."),
                    onlyThrough: z.array(z.string()).describe("Names of the people with no password and no passkey, who sign in only through a provider."),
                    signIns: z.int().describe("Sign-ins through a provider in the last 30 days."),
                    onLoginPage: z.array(z.string()).describe("The providers that are on and show as a button on the login page, all of them of the platform."),
                    tenantsWithOwn: z.int().describe("The tenants that bring a provider of their own."),
                    byEmail: z.array(z.string()).describe("The domains of the providers of tenants that are on, which reach them from the login page."),
                }),
                passwordSignIn: z.boolean().describe("Whether people may sign in with a password, which DISABLE_EMAIL_LOGIN turns off."),
                passkeys: z.boolean().describe("Whether people may sign in with a passkey, a setting of DBackup."),
                autoRedirect: z.string().nullable().describe("The provider OIDC_AUTO_REDIRECT sends the login page to."),
                callbackBase: z.string().describe("Every callback URL starts with this, the address of DBackup better-auth knows."),
                adapters: z.array(object({
                    id: z.string(),
                    name: z.string(),
                    inputs: z.array(object({
                        name: z.string(),
                        label: z.string(),
                        type: z.enum(["url", "password", "text"]),
                        placeholder: z.string().optional(),
                        required: z.boolean().optional(),
                        description: z.string().optional(),
                        defaultValue: z.string().optional(),
                    })),
                })),
                tenants: z.array(SsoTenant).describe("The tenants whose providers the tab lists, the home tenant first, for the Belongs to column, its filter and the form: every tenant, or the ones a platform group of some tenants reaches."),
                manage: object({
                    groups: z.array(object({
                        id: z.string(),
                        tenantId: z.string().describe("The tenant of the group, which a provider has to belong to for the group to be picked."),
                        name: z.string(),
                        superAdmin: z.boolean(),
                        permissions: z.array(z.string()),
                        members: z.int(),
                    })),
                }).nullable().describe("For a platform admin, the only one who changes the providers: the groups of every tenant new people can start in."),
            })) },
            403: "An API key, or the permission is missing",
        },
    },

    "GET /platform/users": {
        tag: "Platform",
        id: "listPlatformUsers",
        title: "Every Account",
        text: `
            Every account of the instance once, with its tenants, its group in each and its platform
            group, never a password hash or a token. Someone of a platform group of some tenants sees the
            people of those tenants. For a signed-in person only, an API key gets \`403\`.
        `,
        access: "`platform-accounts:read`",
        answers: {
            200: { text: "The accounts, shaped like the answer of `GET /users` in All tenants", schema: found(object({
                users: z.array(UserRow),
                groups: z.array(UsersGroup),
                stats: UsersStats,
                viewerPlatformAdmin: z.boolean().describe("The viewer is a platform admin, who may give every group and change every account."),
                passwordPolicy: PasswordPolicy.describe("The rules of Settings > Passwords, which Generate and the ticks under a new password follow."),
                homeTenant: z.boolean().describe("The home tenant, the only one where an account may stay without a group."),
                allTenants: z.boolean().describe("Every account of the instance once, for Users & Groups of the Platform. Each row names its tenants with the group in each, and none has a group of its own. The groups are the ones of every tenant, each with its tenant."),
                managedTenants: z.array(z.string()).nullish().describe("On the list of every account, the tenants whose members the viewer looks after, those their platform group reaches. Null or left out for every tenant, like for a platform admin."),
                givableGroups: z.array(z.string()).nullish().describe("On the list of every account, the groups the viewer may give and take, each in its tenant: those of a tenant they look after that may do no more than they may there. Null or left out for every group, like for a platform admin."),
                newUserTenants: z.array(z.string()).nullish().describe("On the list of every account, the tenants New user may make an account in: those the viewer's right to manage the accounts of the platform reaches, and those where they may manage the users. Null or left out for every tenant, like for a platform admin."),
                newUserGroups: z.array(z.string()).nullish().describe("On the list of every account, the groups New user may give, each in its tenant: those of a tenant of `newUserTenants` that may do no more than the viewer may there. Null or left out for every group, like for a platform admin."),
            })) },
            403: "An API key, or the permission is missing",
        },
    },

    "GET /platform/groups": {
        tag: "Platform",
        id: "listPlatformTenantGroups",
        title: "Groups of Every Tenant",
        text: `
            The groups of every tenant with their tenant and members, read only, and the groups the
            platform makes for tenants. A group is changed in its tenant. Someone of a platform group of
            some tenants sees the groups of those tenants. For a signed-in person only, an API key gets
            \`403\`.
        `,
        access: "`platform-accounts:read`",
        answers: {
            200: { text: "The groups, shaped like the answer of `GET /groups` with `allTenants` true", schema: found(object({
                groups: z.array(object({
                    id: z.string(),
                    name: z.string(),
                    tenantId: z.string().optional().describe("The tenant it belongs to, on the list of every tenant of the Platform. Absent inside a tenant."),
                    superAdmin: z.boolean().describe("The group with every permission (`fullAccess`), which nobody edits or deletes."),
                    fromPlatform: z.boolean().describe("A group the platform gives the tenant, which its admins give to people and only the platform changes."),
                    permissions: z.array(z.string()),
                    members: z.array(GroupMember).describe("Its members, who hold it in its tenant."),
                    createdAt: moment(),
                    made: GroupActor.nullable(),
                    changed: GroupActor.nullable(),
                })),
                templates: z.array(TenantGroupTemplateRow).optional().describe("The groups the platform makes for tenants, on Users & Groups of the Platform only."),
                stats: GroupsStats,
                people: z.array(GroupPerson).nullable().describe("The people of the tenant the list is for, only for a viewer who may see the users."),
                viewerPlatformAdmin: z.boolean().describe("The viewer is a platform admin, who may give every group."),
                allTenants: z.boolean().describe("The groups of every tenant, read only, for Users & Groups of the Platform. A group is changed in its tenant."),
            })) },
            403: "An API key, or the permission is missing",
        },
    },

    "GET /platform/platform-groups": {
        tag: "Platform",
        id: "listPlatformGroups",
        title: "Platform Groups",
        text: `
            Platform admin, built in, and the platform groups of the people of the MSP with their rights,
            their tenants and their members, and what the caller may give. For a signed-in person only,
            an API key gets \`403\`.
        `,
        access: "`platform-accounts:read`",
        answers: {
            200: { text: "The platform groups", schema: found(object({
                groups: z.array(object({
                    id: z.string(),
                    name: z.string(),
                    builtIn: z.boolean().describe("Platform admin, which holds every right, and which nobody edits or deletes."),
                    platformPermissions: z.array(z.string()),
                    tenantPermissions: z.array(z.string()),
                    tenantIds: z.array(z.string()).describe("The tenants of its scope while it does not cover every tenant."),
                    members: z.array(GroupMember),
                    createdAt: moment(),
                    made: GroupActor.nullable(),
                    changed: GroupActor.nullable(),
                    allTenants: z.boolean().describe("Every tenant, the ones made later too."),
                })).describe("Platform admin first, then the others by name."),
                tenants: z.array(object({
                    id: z.string(),
                    name: z.string(),
                    isHome: z.boolean(),
                    jobs: z.int(),
                    databases: z.int(),
                })).describe("The tenants the viewer may name: every tenant for a platform admin, the ones they may open for anyone else."),
                accounts: z.int().describe("Every account of the instance, for \"7 of 23 accounts with a platform group\"."),
                viewer: object({
                    platformAdmin: z.boolean(),
                    permissions: z.array(z.string()).describe("What the viewer may do now, which holds their rights on the platform."),
                    group: object({
                        platformPermissions: z.array(z.string()),
                        tenantPermissions: z.array(z.string()),
                        allTenants: z.boolean().describe("Every tenant, the ones made later too."),
                        tenantIds: z.array(z.string()).describe("The tenants of its scope while it does not cover every tenant."),
                    }).nullable().describe("Their own platform group, none for a platform admin or someone without one."),
                    groupId: z.string().nullable().describe("The id of their own platform group, which they never change themselves."),
                }),
            })) },
            403: "An API key, or the permission is missing",
        },
    },
} satisfies RouteNotes;
