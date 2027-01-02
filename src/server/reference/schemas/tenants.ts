import { z } from "zod";

import { moment, object } from "../describe";
import { ErrorAnswer } from "./common";

export const TenantAllowances = object({
    databases: z.boolean(),
    directorySources: z.boolean(),
    destinations: z.boolean(),
    channels: z.boolean(),
    apiKeys: z.boolean(),
}).meta({ id: "TenantAllowances", description: "What a tenant adds itself. Off stops new ones only, but API keys, whose keys stop working" });

export const TenantNetwork = object({
    blocks: z.boolean().describe("Its connections reach no address of the local network outside `allowed`."),
    allowed: z.array(z.string()).meta({ description: "The CIDR ranges it reaches anyway", example: ["10.20.0.0/16"] }),
}).meta({ id: "TenantNetwork", description: "Whether the connections of a tenant reach the local network of the server, never blocked for the home tenant" });

export const Tenant = object({
    id: z.string().meta({ example: "cm2x8k1q40000acme" }),
    name: z.string().meta({ example: "Acme Corp" }),
    isHome: z.boolean().describe("The home tenant, which holds what the platform owns and is never deleted"),
    sharesWithCustomers: z.boolean().describe("Gives databases, destinations and channels to other tenants"),
    logo: z.string().nullable().meta({ description: "Where its logo is served, null without one", example: "/api/tenants/cm2x8k1q40000acme/logo?v=1760000000000" }),
    members: z.int().meta({ example: 3 }),
    connections: z.int().meta({ example: 5 }),
    jobs: z.int().meta({ example: 4 }),
    databases: z.int().meta({ description: "How many databases it holds", example: 12 }),
    health: z.enum(["failed", "partial"]).nullable().describe("Failed when the newest backup of one of its jobs failed, partial when one missed a copy"),
    createdAt: moment(),
    allowances: TenantAllowances,
    provided: object({ destinations: z.int(), channels: z.int() }).describe("The destinations and channels other tenants share with it"),
    gives: object({ destinations: z.int(), channels: z.int() }).describe("The destinations and channels it shares with other tenants"),
    onDemand: object({
        perDay: z.int().nullable().describe("How many backups a day it may start of every database given to it, null for none"),
        own: z.int().describe("The databases and rules of now that set a number of their own"),
    }).describe("Backups on demand: how many a day it may start of every database given to it, null for none, and how many databases and rules of now set a number of their own instead."),
    network: TenantNetwork,
}).meta({ id: "Tenant", description: "A tenant as Platform > Tenants lists it" });

export const TenantPartialChange = ErrorAnswer.extend({
    data: object({
        saved: z.array(z.enum(["name", "sharesWithCustomers", "onDemandPerDay", "allowances", "network"])).describe("The fields saved before the refusal"),
    }),
}).meta({ id: "TenantPartialChange" });
