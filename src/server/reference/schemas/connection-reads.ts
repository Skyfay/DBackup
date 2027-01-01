import { z } from "zod";

import { moment, object } from "../describe";

export const HealthCheckEntry = object({
    id: z.string(),
    status: z.enum(["ONLINE", "DEGRADED", "OFFLINE"]),
    latencyMs: z.int().meta({ example: 45 }),
    createdAt: moment(),
    error: z.string().nullable(),
}).meta({ id: "HealthCheckEntry" });
