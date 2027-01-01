import type { FastifyInstance } from "fastify";

import { getViewer, type AuthContext } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { NotFoundError } from "@/lib/logging/errors";
import { IMAGE_SECURITY_HEADERS, servedImageType } from "@/lib/server/image-response";
import { unauthorized } from "@/lib/server/unauthorized";
import { formLimitFor, readFormWithin } from "@/lib/server/upload-size";
import { auditService } from "@/services/audit-service";
import { accountLogOrigin } from "@/services/audit/account-log";
import { readPublicLoginImage } from "@/services/system/login-image-service";
import { findTenantLogo, mayViewTenantLogo, removeTenantLogo, saveTenantLogo, TENANT_LOGO_MAX_BYTES } from "@/services/tenant/tenant-logo-service";
import { tenantService } from "@/services/tenant/tenant-service";
import { TENANT_SETTINGS_AREA } from "@/services/tenant/tenant-settings-audit";
import { findVisibleAvatar } from "@/services/user/account-visibility";
import { AVATAR_MAX_BYTES, removeAvatar, saveAvatar } from "@/services/user/avatar-service";
import { apiRoute, refuse } from "../api-route";

const TENANT_GONE = "The tenant no longer exists.";

interface StoredPicture { data: Uint8Array; mimeType: string; updatedAt?: Date }

/** The answer with a stored picture, 404 without one, for the browser alone or for every cache on the way. */
function pictureResponse(request: Request, picture: StoredPicture | null, cache: "private" | "public"): Response {
    // A stored row of another type than an upload is stored with is never served.
    const type = servedImageType(picture?.mimeType);
    if (!picture || !type) return new Response(null, { status: 404 });
    return new Response(Buffer.from(picture.data), {
        headers: {
            ...IMAGE_SECURITY_HEADERS,
            "Content-Type": type,
            "Content-Length": String(picture.data.length),
            // The address carries the time of the picture in `?v=`, so a new picture gets a new address
            // and the browser keeps each one for good. Without it an hour.
            "Cache-Control": new URL(request.url).searchParams.has("v") ? `${cache}, max-age=31536000, immutable` : `${cache}, max-age=3600`,
            ...(picture.updatedAt ? { "Last-Modified": picture.updatedAt.toUTCString() } : {}),
        },
    });
}

/** The `file` of an upload, or why it is refused. The form is refused before the whole body is read, which would hold it in memory. */
async function uploadedPicture(request: Request, maxBytes: number, tooLargeSentence: string): Promise<{ bytes: Uint8Array; refused?: undefined } | { bytes?: undefined; refused: Response }> {
    const { form, tooLarge } = await readFormWithin(request, formLimitFor(maxBytes));
    if (tooLarge) return { refused: refuse(413, tooLargeSentence) };
    const file = form?.get("file");
    if (!(file instanceof File)) return { refused: refuse(400, "Pick a picture to upload.") };
    if (file.size > maxBytes) return { refused: refuse(400, tooLargeSentence) };
    return { bytes: new Uint8Array(await file.arrayBuffer()) };
}

/** A change of a logo touches only the tenant the request acts in, whose right was checked. Another one is changed from inside it. */
function refuseOtherTenant(ctx: AuthContext, tenantId: string): Response | null {
    return ctx.tenantId === tenantId ? null : refuse(403, "Open the tenant to change its logo.");
}

/** The pictures of the people, the logos of the tenants and the picture of the login page. */
export function pictureRoutes(app: FastifyInstance): void {
    /**
     * The picture of a person, to whoever sees their name beside it, see `maySeePicture`. Anyone else
     * gets the answer of a person without a picture, and the page shows initials. Its type was read
     * from its bytes when it was stored.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/avatar/:userId",
        signedIn: "it shows in the lists of every page, to whoever sees the name beside it",
        failure: "The picture could not be loaded",
        handler: async ({ ctx, params, request }) => {
            const avatar = await findVisibleAvatar(ctx, params.userId);
            return pictureResponse(request, avatar && { data: avatar.data, mimeType: avatar.mimeType }, "private");
        },
    });

    /**
     * A new picture of the signed-in person, `file` in a form, in place of the one before. A route
     * rather than a Server Action, since an action takes one megabyte at most and a photo is often more.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/user/avatar",
        signedIn: "the own picture of a signed-in session, never of an API key",
        failure: "The picture could not be saved.",
        handler: async ({ request }) => {
            const user = await getViewer();
            if (!user) return unauthorized();
            const { bytes, refused } = await uploadedPicture(request, AVATAR_MAX_BYTES, "The picture is larger than 5 MB.");
            if (refused) return refused;
            const url = await saveAvatar(user.id, bytes);
            await auditService.log(user.id, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.USER, {
                name: user.name,
                changes: [{ field: "Picture", from: user.image ? "A picture" : null, to: "A new picture" }],
            }, user.id, await accountLogOrigin(user, user.id));
            return Response.json({ success: true, data: { url } });
        },
    });

    /** Removes the picture of the signed-in person, who shows with initials again. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/user/avatar",
        signedIn: "the own picture of a signed-in session, never of an API key",
        failure: "The picture could not be removed.",
        handler: async () => {
            const user = await getViewer();
            if (!user) return unauthorized();
            if (!user.image) return Response.json({ success: true });
            await removeAvatar(user.id);
            await auditService.log(user.id, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.USER, {
                name: user.name,
                changes: [{ field: "Picture", from: "A picture", to: null }],
            }, user.id, await accountLogOrigin(user, user.id));
            return Response.json({ success: true });
        },
    });

    /**
     * The logo of a tenant, for its people and for platform admins, who see every tenant. Anyone else
     * gets the answer of a tenant without a logo. Its type was read from its bytes when it was stored.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/tenants/:id/logo",
        signedIn: "mayViewTenantLogo decides, the people of the tenant need no right for it",
        failure: "The logo could not be loaded.",
        handler: async ({ ctx, params: { id }, request }) => {
            const logo = (await mayViewTenantLogo(ctx, id)) ? await findTenantLogo(id) : null;
            return pictureResponse(request, logo && { data: logo.data, mimeType: logo.mimeType }, "private");
        },
    });

    /**
     * A new logo of the tenant the request acts in, `file` in a form, in place of the one before. A
     * route rather than a Server Action, like the picture of a person, for the size of a file.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/tenants/:id/logo",
        requires: PERMISSIONS.TENANT_SETTINGS.WRITE,
        failure: "The logo could not be saved.",
        handler: async ({ ctx, params: { id }, request }) => {
            const refused = refuseOtherTenant(ctx, id);
            if (refused) return refused;
            const upload = await uploadedPicture(request, TENANT_LOGO_MAX_BYTES, "The logo is larger than 1 MB.");
            if (upload.refused) return upload.refused;

            const tenant = await tenantService.find(id);
            if (!tenant) return refuse(404, TENANT_GONE);
            try {
                const saved = await saveTenantLogo(id, upload.bytes);
                await auditService.logFor(ctx, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.TENANT, {
                    name: tenant.name,
                    area: TENANT_SETTINGS_AREA,
                    changes: [{ field: "Logo", from: saved.replaced ? "A logo" : null, to: "A new logo" }],
                }, id);
                return Response.json({ success: true, data: { url: saved.url } });
            } catch (error: unknown) {
                if (error instanceof NotFoundError) return refuse(404, TENANT_GONE);
                throw error;
            }
        },
    });

    /** Removes the logo of the tenant the request acts in, which shows its initials again. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/tenants/:id/logo",
        requires: PERMISSIONS.TENANT_SETTINGS.WRITE,
        failure: "The logo could not be removed.",
        handler: async ({ ctx, params: { id } }) => {
            const refused = refuseOtherTenant(ctx, id);
            if (refused) return refused;
            const tenant = await tenantService.find(id);
            if (!tenant) return refuse(404, TENANT_GONE);
            if (await removeTenantLogo(id)) {
                await auditService.logFor(ctx, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.TENANT, {
                    name: tenant.name,
                    area: TENANT_SETTINGS_AREA,
                    changes: [{ field: "Logo", from: "A logo", to: null }],
                }, id);
            }
            return Response.json({ success: true });
        },
    });

    /**
     * The picture of the login page. It answers only while Your own image is picked under Settings,
     * Sign-in, and only with that one picture, whose type was read from its bytes when it was stored.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/login-image",
        open: "the login page shows it before anyone signs in",
        failure: "The picture could not be loaded",
        handler: async ({ request }) => pictureResponse(request, await readPublicLoginImage(), "public"),
    });
}
