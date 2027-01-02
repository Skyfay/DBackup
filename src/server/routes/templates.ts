import type { FastifyInstance } from "fastify";

import { tenantOf } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getTemplatesModel } from "@/services/templates/templates-model";
import { apiRoute } from "../api-route";

export function templateRoutes(app: FastifyInstance): void {
    /** The Templates page: the five kinds of templates, each with the jobs, destinations and folders that use it. */
    apiRoute(app, {
        method: "GET",
        url: "/api/templates",
        requires: PERMISSIONS.TEMPLATES.READ,
        failure: "The templates could not be loaded",
        handler: async ({ ctx }) => {
            // The page asks for a tenant first, All tenants would mix the lists of every tenant.
            tenantOf(ctx);
            return Response.json({ success: true, data: await getTemplatesModel() });
        },
    });
}
