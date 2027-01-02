import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { ErrorAnswer, SuccessResponse } from "./schemas/common";
import { AssignmentRule, ConnectionShare, ShareTenantUse, SourceAssignments } from "./schemas/connection-sharing";

export const connectionSharingNotes = {
    "GET /adapters/:id/database-assignments": {
        tag: "Adapters",
        id: "getDatabaseAssignments",
        title: "Database Assignments",
        text: `
            The databases of a shared database server with the tenant each belongs to now, every
            assignment with its start and end, the rules that give databases away by their name, and
            the tenants a database can be given to. The databases are the ones DBackup last read from
            the server. Requires \`platform-sharing:read\` or \`platform-sharing:write\`, rights on the
            platform that a platform group gives. An API key holds them only when it was made in a
            tenant that shares with customers, by someone who holds them.
        `,
        answers: {
            200: { text: "The databases of the server and who they belong to", schema: found(SourceAssignments) },
            404: "No database source with this ID in the tenant of the caller",
        },
    },

    "PUT /adapters/:id/database-assignments": {
        tag: "Adapters",
        id: "assignDatabases",
        title: "Assign Databases",
        text: `
            Gives databases of a shared database server to tenants, up to 500 at once, for a hosting
            panel that creates them. A \`null\` tenant takes a database back, so it belongs to nobody but
            the tenant of the server. A database that changes hands ends its current assignment, so the
            backups made before stay with the tenant that had it then. A start never lies in the future,
            and a backdated one never before the end of the previous assignment of the name. Requires
            \`platform-sharing:write\`, a right on the platform that a platform group gives. An API key
            holds it only when it was made in a tenant that shares with customers by someone who holds it,
            like the key of a hosting panel. The server belongs to a tenant that shares with customers.
            The key of someone of a platform group of selected tenants gives databases to those tenants
            only and takes them only from them.
        `,
        body: {
            "assignments[].database": { description: "The name of the database on the server", example: "shop_acme" },
            "assignments[].tenantId": { description: "The tenant the database belongs to, null to take it back. The IDs come from `customers` of the GET", example: "cm2x8k1q40000acme" },
            "assignments[].validFrom": { description: "When the tenant's backups of it start, now when left out. An earlier day shows older backups too", example: "2026-10-01T00:00:00.000Z", format: "date-time", type: "string" },
        },
        example: { assignments: [{ database: "shop_acme", tenantId: "cm2x8k1q40000acme", validFrom: "2026-10-01T00:00:00.000Z" }, { database: "shop_old", tenantId: null }] },
        answers: {
            200: { text: "How many databases changed hands", schema: found(object({
                changed: z.int().meta({ description: "The databases whose tenant changed. One that belongs to the tenant already is left as it is", example: 2 }),
            })) },
            400: "Invalid body, a start in the future, a server of a tenant that does not share with customers (taking back included), a database given on a server of Redis or Valkey, whose backup holds every database in one snapshot, the tenant of the server itself, a tenant that does not exist, or a database given to or taken from a tenant the platform group of the owner of the key does not reach. Nothing changes",
            404: "No database source with this ID in the tenant of the caller",
        },
    },

    "GET /adapters/:id/database-assignments/rules": {
        tag: "Adapters",
        id: "listAssignmentRules",
        title: "List Assignment Rules",
        text: `
            The rules of a shared database server that give its databases away by their name, the ended
            ones too, which still decide the backups of their time, the highest priority first. The same
            list is \`rules\` of \`GET /adapters/{id}/database-assignments\`.
        `,
        answers: {
            200: { text: "The rules", schema: found(z.array(AssignmentRule)) },
            404: "No database source with this ID in the tenant of the caller",
        },
    },

    "POST /adapters/:id/database-assignments/rules": {
        tag: "Adapters",
        id: "addAssignmentRule",
        title: "Add Assignment Rule",
        text: `
            Adds a rule: every database of the server whose name matches \`pattern\` (\`*\` for any text)
            goes to the tenant, unless an assignment by name or a rule of a higher priority holds it, or
            of equal priority an older one. A new rule never ranks above a rule of a tenant beyond the
            platform group of the caller. Written into the audit log of the tenant of the server with the key.
        `,
        access: "`platform-sharing:write`, in the tenant of the server, which shares with customers. Someone of a platform group of some tenants, and their key, adds rules for the tenants it reaches only.",
        body: {
            pattern: { example: "acme_*" },
            tenantId: { example: "cm2x8k1q40000acme" },
            validFrom: { description: "When the customer's backups of what it gives start, now when left out", format: "date-time", type: "string" },
            onDemandPerDay: "Backups on demand a day of each database it gives, null to follow the tenant, 0 for none",
        },
        example: { pattern: "acme_*", tenantId: "cm2x8k1q40000acme", priority: 10 },
        answers: {
            201: { text: "The new rule", schema: found(AssignmentRule) },
            400: "Invalid body, a server of a tenant that does not share, a server of Redis or Valkey, whose backup holds every database in one snapshot, the tenant of the server itself, or a tenant beyond the platform group of the caller",
            403: "The permission is missing, or the request reads All tenants",
            404: "No database source with this ID in the tenant of the caller",
        },
    },

    "DELETE /adapters/:id/database-assignments/rules/:ruleId": {
        tag: "Adapters",
        id: "removeAssignmentRule",
        title: "End Assignment Rule",
        params: { ruleId: "The id of the rule" },
        text: `
            Ends a rule. The backups made while it gave a database stay with its customer, like after an
            ended assignment. Written into the audit log of the tenant of the server with the key.
        `,
        access: "`platform-sharing:write`, in the tenant of the server, for a rule of a tenant the platform group of the caller reaches",
        answers: {
            200: { text: "Ended", schema: SuccessResponse },
            400: "A rule of a tenant beyond the platform group of the caller",
            404: "No such rule on a database source of the tenant of the caller",
        },
    },

    "GET /adapters/:id/share": {
        tag: "Adapters",
        id: "getConnectionShare",
        title: "Connection Sharing",
        text: `
            Who gets a destination or a notification channel of the tenant of the request: every other
            tenant or the ones named, the terms, how each tenant uses it, and the tenants the caller may
            share it with (\`candidates\`) with what their platform group leaves out (\`reach\`).
        `,
        access: "`platform-sharing:read` or `platform-sharing:write`, in the tenant of the connection, never All tenants. An API key holds them only when it was made in a tenant that shares with customers by someone who holds them.",
        answers: {
            200: { text: "The sharing of the connection", schema: found(ConnectionShare) },
            400: "A connection that is no destination and no channel",
            404: "No connection with this ID in the tenant of the caller",
        },
    },

    "PUT /adapters/:id/share": {
        tag: "Adapters",
        id: "shareConnection",
        title: "Share Connection",
        text: `
            Sets who gets a destination or a channel: every other tenant, the ones named, or nobody with
            an empty list. A tenant that loses a destination loses its backups on it and every link to it,
            and one that loses a channel every link to it, so without \`confirmed\` the answer is \`409\` with
            what each would lose and nothing changes. A
            destination a job of the tenant writes into \`tenants/\` with is refused. Written into the audit
            log of the tenant and of each tenant that lost it, with the key.
        `,
        access: "`platform-sharing:write`, in a tenant that shares with customers. Someone of a platform group of some tenants, and their key, shares with and takes from the tenants it reaches only, and a share with every tenant needs a reach of every tenant.",
        body: {
            allTenants: "Every other tenant, the ones made later too",
            tenantIds: "The tenants that get it while `allTenants` is false",
            encryptedOnly: "A destination, a job of a customer writes to it only with a key of its Vault",
            ownRecipients: "An email channel, each customer names its own recipients",
            confirmed: "Go on although a tenant loses the destination with its backups, or the channel with its links to it",
        },
        example: { allTenants: false, tenantIds: ["cm2x8k1q40000acme", "cm2x8k1q40000glob"], encryptedOnly: true },
        answers: {
            200: { text: "Saved", schema: found(object({
                gained: z.array(z.string()).meta({ description: "The names of the tenants that got it", example: ["Globex"] }),
                lost: z.array(object({ name: z.string(), backups: z.int(), jobs: z.int() })),
            })) },
            400: "Invalid body, a tenant that shares nothing, a tenant that is gone or beyond the platform group of the caller, or a storage that did not answer while it took the destination away",
            403: "The permission is missing, or the request reads All tenants",
            404: "No connection with this ID in the tenant of the caller",
            409: { text: "A tenant loses the destination or the channel and `confirmed` is missing, with what each loses in `data.losing`", schema: ErrorAnswer.extend({ data: object({ losing: z.array(ShareTenantUse) }) }) },
        },
    },
} satisfies RouteNotes;
