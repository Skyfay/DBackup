import { z } from "zod";

import { moment, object } from "../describe";

export const MovePlace = object({ sourceId: z.string(), serverName: z.string(), databaseName: z.string() }).meta({ id: "MovePlace", description: "A database on a server, one end of a move" });

export const SourceAssignments = object({
    databases: z.array(object({
        name: z.string().meta({ example: "shop_acme" }),
        sizeInBytes: z.int().nullable().meta({ example: 52428800 }),
        owner: object({
            tenantId: z.string(),
            tenantName: z.string().meta({ example: "Acme Corp" }),
            via: z.enum(["assignment", "rule"]),
            since: moment(),
            onDemandPerDay: z.int().nullable().describe("The backups on demand a day the assignment or the rule stores for it: null to follow the tenant, 0 for none, else its own number"),
            tenantOnDemand: z.int().nullable().describe("The backups on demand a day the platform lets the tenant start of every database, null for none"),
        }).nullable().describe("The tenant it belongs to now, null when it belongs to nobody but the tenant of the server"),
        backups: z.int().meta({ description: "The backups of it the destinations of the server keep, one per backup however many copies", example: 30 }),
    })).describe("The databases DBackup last read from the server, by name"),
    assignments: z.array(object({
        id: z.string(),
        databaseName: z.string(),
        tenantId: z.string().nullable().describe("Null when the tenant of the server took the database back"),
        tenantName: z.string().nullable().describe("Null without a tenant, `A deleted tenant` for a tenant deleted since"),
        validFrom: moment(),
        validUntil: moment().nullable().describe("Null while it holds"),
        createdAt: moment().describe("When it was given"),
        byName: z.string().nullable().describe("The user who gave it, null when it came without one or the user is gone"),
        movedTo: MovePlace.nullable().describe("Where the database went, on the assignment its move to another server ended"),
        movedFrom: MovePlace.nullable().describe("Where the database came from, on the assignment a move to this server started"),
        onDemandPerDay: z.int().nullable().describe("The backups on demand a day it stores, null to follow the tenant, 0 for none"),
    })).describe("Every assignment, the ended ones too, newest first"),
    rules: z.array(object({
        id: z.string(),
        pattern: z.string().meta({ example: "shop_*" }),
        tenantId: z.string(),
        tenantName: z.string().describe("`DELETED_TENANT` for a tenant deleted since, `TENANT_BEYOND_REACH` for one beyond the reach of the viewer."),
        priority: z.int().meta({ example: 0 }),
        validFrom: moment(),
        validUntil: moment().nullable().describe("When the rule was removed or its tenant deleted, null while it gives. An ended rule still decides the backups of its time"),
        createdAt: moment(),
        onDemandPerDay: z.int().nullable().describe("The backups on demand a day it stores for each database it gives, null to follow the tenant, 0 for none"),
        tenantOnDemand: z.int().nullable().describe("The backups on demand a day the platform lets the tenant start of every database, null for none"),
    })).describe("Every rule that gives databases away by their name, the ended ones too, the highest priority first"),
    customers: z.array(object({
        id: z.string().meta({ example: "cm2x8k1q40000acme" }),
        name: z.string().meta({ example: "Acme Corp" }),
    })).describe(`
        The tenants a database can be given to, every tenant but the one of the server that the
        platform group of the caller reaches. For a platform admin, a platform group of all tenants
        and their keys every tenant but the one of the server
    `),
    tenants: z.array(object({
        id: z.string().meta({ example: "cm2x8k1q40000acme" }),
        name: z.string().meta({ example: "Acme Corp" }),
    })).describe("Every tenant but the one of the server, by name"),
    backupDates: z.record(z.string(), z.array(moment())).describe("When each database a tenant ever held was backed up, of the backups kept, oldest first, by its name"),
}).meta({ id: "SourceAssignments", description: "Which tenant each database of a shared server belongs to" });

export const AssignmentRule = object({
    id: z.string(),
    pattern: z.string().meta({ example: "acme_*" }),
    tenantId: z.string(),
    tenantName: z.string().meta({ description: "`DELETED_TENANT` for a tenant deleted since, `TENANT_BEYOND_REACH` for one beyond the reach of the viewer.", example: "Acme Corp" }),
    priority: z.int().meta({ example: 10 }),
    validFrom: moment(),
    validUntil: moment().nullable().describe("When the rule ended, null while it gives"),
    createdAt: moment(),
    onDemandPerDay: z.int().nullable().describe("What it stores for backups on demand of each database it gives: null as the customer, 0 none, else its own number a day."),
    tenantOnDemand: z.int().nullable().describe("The backups a day the platform lets the customer start of every database, null for none."),
}).meta({ id: "AssignmentRule" });

export const ShareTenantUse = object({
    tenantId: z.string(),
    name: z.string().meta({ example: "Acme Corp" }),
    jobs: z.int().describe("Its jobs that write to the destination, or that tell the channel"),
    templates: z.int().describe("A channel, its notification templates that name it"),
    backups: z.int().nullable().describe("A destination, its backups there at the last measurement"),
    size: z.int().nullable(),
    jobsWithoutKey: z.int().describe("A destination that asks for encrypted backups: its jobs without a key, which write nothing to it."),
    lastBackup: moment().nullable().describe("A destination: when its last backup there ended."),
}).meta({ id: "ShareTenantUse", description: "How one tenant uses a shared destination or channel" });

export const ConnectionShare = object({
    configId: z.string(),
    name: z.string().meta({ example: "NAS Zurich" }),
    kind: z.enum(["destination", "channel"]),
    email: z.boolean().describe("An email channel, which may let each customer name its recipients"),
    shared: z.boolean().describe("Whether anybody gets it now."),
    cleanupPending: z.boolean().describe("Shared with nobody while what its customers left could not be deleted yet"),
    settings: object({
        allTenants: z.boolean(),
        tenantIds: z.array(z.string()).describe("The tenants that get it while it is not shared with every tenant."),
        encryptedOnly: z.boolean().describe("A destination: a job of a customer writes to it only with a key of its Vault."),
        ownRecipients: z.boolean().describe("An email channel: each customer names its own recipients."),
    }),
    candidates: z.array(object({ id: z.string(), name: z.string() })).describe("The other tenants the caller may share it with"),
    reach: object({
        allTenants: z.string().nullable().describe("Why All tenants cannot be picked, and while the share covers every tenant why nothing changes."),
        terms: z.string().nullable().describe("Why the terms cannot change: they hold for tenants beyond the reach too."),
        beyond: z.boolean().describe("Whether tenants beyond the reach get it now, which a change keeps as they are. Never which or how many."),
    }).describe("What the platform group of the caller leaves out of a change"),
    own: object({ backups: z.int().nullable(), size: z.int().nullable() }).nullable().describe("A destination, what its own tenant keeps there"),
    uses: z.array(ShareTenantUse).describe("Each tenant that gets it now and that the viewer reaches. The others are only `reach.beyond`."),
}).meta({ id: "ConnectionShare" });
