import { z } from "zod";

import { object } from "../describe";

export const SsoTenant = object({ id: z.string(), name: z.string() }).meta({ id: "SsoTenant" });
