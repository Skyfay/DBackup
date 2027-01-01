import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { SuccessResponse } from "./schemas/common";

export const picturesNotes = {
    "GET /tenants/:id/logo": {
        tag: "Tenants",
        id: "getTenantLogo",
        title: "Tenant Logo",
        text: `
            The logo of a tenant, for its people, the platform groups that reach it and platform admins,
            who see every tenant. An API key sees the logo of its own tenant only. Anyone else gets \`404\`,
            like for a tenant without a logo.
        `,
        query: { v: "The time of the logo, which makes the answer cacheable for a year" },
        answers: {
            200: { text: "The picture", file: ["image/png", "image/jpeg", "image/gif", "image/webp"] },
            401: "Not signed in and no API key",
            404: "No logo, or a tenant the caller does not see",
        },
    },

    "POST /tenants/:id/logo": {
        tag: "Tenants",
        id: "uploadTenantLogo",
        title: "Upload Tenant Logo",
        text: `
            Replaces the logo of the tenant the request acts in with \`file\` of a form, PNG, JPEG, GIF or
            WebP, read from its bytes, at most 1 MB. The logo of another tenant is changed from inside
            that tenant.
        `,
        form: z.object({ file: z.file().describe("The picture") }),
        answers: {
            200: { text: "Saved", schema: found(object({ url: z.string().describe("The address of the new logo") })) },
            403: "The permission is missing, or the id names another tenant than the one the request acts in",
            404: true,
            413: "The request is larger than 1 MB and a form",
        },
    },

    "DELETE /tenants/:id/logo": {
        tag: "Tenants",
        id: "removeTenantLogo",
        title: "Remove Tenant Logo",
        text: "Removes the logo of the tenant the request acts in, which shows its initials again.",
        answers: {
            200: { text: "Removed, or there was none", schema: SuccessResponse },
            403: "The permission is missing, or the id names another tenant than the one the request acts in",
            404: true,
        },
    },
} satisfies RouteNotes;
