// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionError } from "@/lib/logging/errors";

const mocks = vi.hoisted(() => ({
    ctx: null as null | { userId: string; permissions: string[]; authMethod?: string; apiKeyId?: string; tenantId?: string },
    readPublic: vi.fn(),
    read: vi.fn(),
    info: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    look: vi.fn(),
    audit: vi.fn(),
}));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: vi.fn().mockResolvedValue(new Headers()), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext: vi.fn(async () => mocks.ctx),
    checkPermissionWithContext: (ctx: { permissions: string[] }, permission: string) => {
        if (!ctx.permissions.includes(permission)) throw new PermissionError(permission);
    },
}));
vi.mock("@/services/audit-service", () => ({ auditService: { log: (...args: unknown[]) => mocks.audit(...args) } }));
vi.mock("@/services/system/system-settings-service", () => ({ getSignInSettings: () => mocks.look() }));
vi.mock("@/services/system/login-image-service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/services/system/login-image-service")>()),
    readPublicLoginImage: () => mocks.readPublic(),
    readLoginImage: () => mocks.read(),
    getLoginImageInfo: () => mocks.info(),
    saveLoginImage: (...args: unknown[]) => mocks.save(...args),
    removeLoginImage: () => mocks.remove(),
}));

const { pictureRoutes } = await import("@/server/routes/pictures");
const { settingsRoutes } = await import("@/server/routes/settings");
const { routeHandler } = await import("../server/serve-routes");
const publicRoute = { GET: routeHandler(pictureRoutes, "GET", "/api/login-image") };
const settingsRoute = { GET: routeHandler(settingsRoutes, "GET", "/api/settings/login-image"), POST: routeHandler(settingsRoutes, "POST", "/api/settings/login-image"), DELETE: routeHandler(settingsRoutes, "DELETE", "/api/settings/login-image") };
const { ValidationError } = await import("@/lib/logging/errors");

const upload = (file: File) => {
    const body = new FormData();
    body.set("file", file);
    return new Request("http://localhost/api/settings/login-image", { method: "POST", body });
};

describe("the routes of the login picture", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.ctx = { userId: "u1", permissions: ["settings:read", "settings:write"] };
    });

    it("serves the picture to everyone while it is picked, with its type and nothing to sniff", async () => {
        mocks.readPublic.mockResolvedValue({ data: new Uint8Array([1, 2, 3]), mimeType: "image/webp", updatedAt: new Date("2026-10-01T10:00:00.000Z") });

        const response = await publicRoute.GET(new Request("http://localhost/api/login-image?v=1790000000000"));

        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe("image/webp");
        expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(response.headers.get("Content-Security-Policy")).toBe("sandbox; default-src 'none'");
        // The address changes with the picture, so the browser asks for it once.
        expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
        expect((await publicRoute.GET(new Request("http://localhost/api/login-image"))).headers.get("Cache-Control")).toBe("public, max-age=3600");
    });

    it("serves no stored type but the four pictures an upload is kept as, also in the preview of the settings", async () => {
        for (const mimeType of ["image/svg+xml", "text/html"]) {
            mocks.readPublic.mockResolvedValue({ data: new Uint8Array([1, 2, 3]), mimeType, updatedAt: new Date() });
            mocks.read.mockResolvedValue({ data: new Uint8Array([1, 2, 3]), mimeType });
            expect((await publicRoute.GET(new Request("http://localhost/api/login-image"))).status).toBe(404);
            expect((await settingsRoute.GET()).status).toBe(404);
        }
        mocks.read.mockResolvedValue({ data: new Uint8Array([1, 2, 3]), mimeType: "image/png" });
        const preview = await settingsRoute.GET();
        expect(preview.headers.get("Content-Type")).toBe("image/png");
        expect(preview.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(preview.headers.get("Content-Security-Policy")).toBe("sandbox; default-src 'none'");
    });

    it("answers 404 while the login page shows the logos", async () => {
        mocks.readPublic.mockResolvedValue(null);

        expect((await publicRoute.GET(new Request("http://localhost/api/login-image"))).status).toBe(404);
    });

    it("refuses an upload without a session and without the right to change the settings", async () => {
        mocks.ctx = null;
        expect((await settingsRoute.POST(upload(new File(["x"], "a.png")))).status).toBe(401);

        mocks.ctx = { userId: "u1", permissions: ["settings:read"] };
        expect((await settingsRoute.POST(upload(new File(["x"], "a.png")))).status).toBe(403);
        expect(mocks.save).not.toHaveBeenCalled();
    });

    it("keeps a new picture and writes which file replaced which", async () => {
        mocks.info.mockResolvedValue({ fileName: "old.png" });
        mocks.save.mockResolvedValue({ fileName: "alps.jpg", mimeType: "image/jpeg", size: 3, updatedAt: "2026-10-01T10:00:00.000Z" });

        const response = await settingsRoute.POST(upload(new File([new Uint8Array([0xff, 0xd8, 0xff])], "alps.jpg")));

        expect(response.status).toBe(200);
        expect(mocks.audit).toHaveBeenCalledWith("u1", "UPDATE", "SYSTEM", { area: "Sign-in", changes: [{ field: "Login image", from: "old.png", to: "alps.jpg" }] }, undefined, { tenantId: "default", apiKeyId: null });
    });

    it("says why a file is refused", async () => {
        mocks.info.mockResolvedValue(null);
        mocks.save.mockRejectedValue(new ValidationError("Only a PNG, JPG or WebP picture works here."));

        const response = await settingsRoute.POST(upload(new File(["<svg/>"], "logo.svg")));

        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ success: false, error: "Only a PNG, JPG or WebP picture works here." });
        expect(mocks.audit).not.toHaveBeenCalled();
    });

    it("removes the picture and writes that the login page shows the logos again", async () => {
        mocks.info.mockResolvedValue({ fileName: "alps.jpg" });
        mocks.look.mockResolvedValue({ loginLook: "image" });

        await settingsRoute.DELETE();

        expect(mocks.remove).toHaveBeenCalled();
        expect(mocks.audit).toHaveBeenCalledWith("u1", "UPDATE", "SYSTEM", {
            area: "Sign-in",
            changes: [{ field: "Login image", from: "alps.jpg", to: null }, { field: "Login page", from: "Your own image", to: "DBackup logos" }],
        }, undefined, { tenantId: "default", apiKeyId: null });
    });

    it("writes a change through an API key of a customer's tenant into the log of the platform, naming the key", async () => {
        mocks.ctx = { userId: "u1", permissions: ["settings:write"], authMethod: "apikey", apiKeyId: "k1", tenantId: "acme" };
        mocks.info.mockResolvedValue({ fileName: "alps.jpg" });
        mocks.look.mockResolvedValue({ loginLook: "logos" });

        await settingsRoute.DELETE();

        expect(mocks.audit).toHaveBeenCalledWith("u1", "UPDATE", "SYSTEM", expect.anything(), undefined, { tenantId: "default", apiKeyId: "k1" });
    });
});
