import { z } from "zod";

import { moment, object } from "../describe";

export const TenantMember = object({
    id: z.string(),
    name: z.string().meta({ example: "Jana Keller" }),
    email: z.string().meta({ example: "jana@acme.example" }),
    image: z.string().nullable(),
    group: object({ id: z.string(), name: z.string().meta({ example: "Operators" }) }),
    platformAdmin: z.boolean(),
}).meta({ id: "TenantMember" });

export const TenantInvitation = object({
    id: z.string(),
    group: object({ id: z.string(), name: z.string() }),
    note: z.string().nullable().meta({ example: "Jana, new at Acme" }),
    createdByName: z.string().nullable(),
    createdAt: moment(),
    expiresAt: moment(),
}).meta({ id: "TenantInvitation" });
