import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { ErrorAnswer } from "./schemas/common";
import { Tenant, TenantPartialChange } from "./schemas/tenants";

export const tenantsNotes = {
    "GET /tenants": {
        tag: "Tenants",
        id: "listTenants",
        title: "List Tenants",
        text: `
            The tenants the caller looks after, with the fields of Platform > Tenants and the numbers of
            their summary, the home tenant first. Every tenant for a platform admin and for a platform
            group of all tenants, the tenants of the platform group otherwise.
        `,
        access: "`platform-tenants:read`. An API key holds it only when it was made in the home tenant by someone who holds it, and reaches what its owner reaches. A key of any other tenant gets `403`.",
        answers: {
            200: { text: "The tenants", schema: found(z.array(Tenant)) },
        },
    },

    "POST /tenants": {
        tag: "Tenants",
        id: "createTenant",
        title: "Create Tenant",
        text: `
            Creates a tenant with the built-in templates and the groups for tenants. Nobody works in it
            yet. A tenant of the MSP that gives databases, destinations and channels to customers says
            so with \`sharesWithCustomers\`. Written into the audit log of the home tenant with the key.
        `,
        access: "`platform-tenants:write`, and a reach of every tenant: a platform admin, a platform group of all tenants, or the key of either. A platform group of some tenants gets `403`, since it would never reach the new tenant.",
        body: {
            name: { description: "A name no other tenant has", example: "Acme Corp" },
            sharesWithCustomers: { default: false },
        },
        example: { name: "Acme Corp" },
        answers: {
            201: { text: "The new tenant", schema: found(object({
                id: z.string().meta({ example: "cm2x8k1q40000acme" }),
                name: z.string().meta({ example: "Acme Corp" }),
            })) },
            409: "Another tenant has this name",
        },
    },

    "GET /tenants/:id": {
        tag: "Tenants",
        id: "getTenant",
        title: "Get Tenant",
        text: `
            One tenant the caller looks after, like the list shows it. A tenant beyond the platform group
            of the caller answers \`404\`, like one that does not exist.
        `,
        answers: {
            200: { text: "The tenant", schema: found(Tenant) },
            404: true,
        },
    },

    "PATCH /tenants/:id": {
        tag: "Tenants",
        id: "updateTenant",
        title: "Change Tenant",
        text: `
            Changes what the Edit dialog of a tenant changes, any of: its name, whether it shares with
            customers, what it adds itself, its backups on demand and its local network. The fields are
            saved one after the other in this order, each with the refusals of the dialog, like a tenant
            that still shares something when its sharing is switched off, or the home tenant, which keeps
            everything it adds and reaches its network. The first refusal stops, and \`data.saved\` names the
            fields saved before it. A change writes into the audit log of the home tenant, and what it
            may add, its network and its backups on demand also into the log of the tenant, with the key.
        `,
        access: "`platform-tenants:write`, for a tenant the caller looks after",
        body: {
            sharesWithCustomers: "Whether its servers, destinations and channels go to customers",
            allowances: "What a tenant adds itself. Off stops new ones only, but API keys, whose keys stop working",
            onDemandPerDay: "How many backups a day it may start of every database given to it, null for none",
            network: "Whether the connections of a tenant reach the local network of the server, never blocked for the home tenant",
            "network.blocks": { example: true },
            "network.allowed": { description: "The CIDR ranges it reaches anyway", example: ["10.20.0.0/16"] },
        },
        example: { name: "Acme AG", allowances: { destinations: false, apiKeys: false }, onDemandPerDay: 3, network: { blocks: true, allowed: ["10.20.0.0/16"] } },
        answers: {
            200: { text: "Every field was saved", schema: found(object({
                saved: z.array(z.enum(["name", "sharesWithCustomers", "onDemandPerDay", "allowances", "network"])).meta({ example: ["name", "allowances", "onDemandPerDay", "network"] }),
                tenant: Tenant,
            })) },
            400: { text: "Invalid body, no field, or a refusal of a setting. Only the refusal of a setting has `data`, whose `saved` names the fields saved before it", schema: z.union([TenantPartialChange, ErrorAnswer]) },
            404: { text: "No tenant with this ID, or one beyond the platform group of the caller. Nothing changed", schema: TenantPartialChange },
            409: { text: "A name another tenant has. `data.saved` names the fields saved before it", schema: TenantPartialChange },
            500: { text: "A field could not be saved. `data.saved` names the fields saved before it", schema: TenantPartialChange },
        },
    },

    "DELETE /tenants/:id": {
        tag: "Tenants",
        id: "deleteTenant",
        title: "Delete Tenant",
        text: `
            Deletes a tenant with everything it holds, like Delete on Platform > Tenants. The backups at
            its destinations stay, and so do the accounts, which lose their membership there. A tenant
            that holds connections, jobs, people, keys, API keys or entries in Recently deleted needs
            \`confirmed=true\`, and the answer without it lists what would go. Never the home tenant, never
            the tenant the caller works in, never while a run of it waits or runs.
        `,
        access: "`platform-tenants:write`, for a tenant the caller looks after",
        query: {
            confirmed: { description: "Deletes a tenant that holds something", enum: ["true", "false"], default: "false" },
        },
        answers: {
            200: { text: "What went with it", schema: found(object({
                name: z.string().meta({ example: "Acme Corp" }),
                connections: z.int().meta({ example: 4 }),
                jobs: z.int().meta({ example: 2 }),
                runs: z.int().meta({ example: 118 }),
                keys: z.int().meta({ example: 1 }),
            })) },
            400: "The home tenant",
            403: "The permission is missing, or the caller works in this tenant",
            404: true,
            409: { text: "The tenant holds something and `confirmed` is missing, with what would go in `data.contents`, or a run of it waits or runs", schema: ErrorAnswer.extend({
                data: object({
                    contents: object({
                        connections: z.int(),
                        jobs: z.int(),
                        members: z.int(),
                        keys: z.int().describe("Its encryption keys, whose backups only open with a recovery kit once they are gone."),
                        apiKeys: z.int(),
                        deleted: z.int().describe("The entries of its Recently deleted, a deleted key among them."),
                    }),
                }),
            }) },
        },
    },
} satisfies RouteNotes;
