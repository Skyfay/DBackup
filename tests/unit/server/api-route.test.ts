// @vitest-environment node
/** In which order a route of the API refuses a request, and what it answers when its work breaks. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { NotFoundError, PermissionError } from "@/lib/logging/errors";
import { requestHeaders } from "@/lib/server/request-headers";
import { apiRoute } from "@/server/api-route";
import { serveRoutes } from "./serve-routes";

const getAuthContext = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/access-control", () => ({
    getAuthContext,
    checkPermissionWithContext: (ctx: { permissions: string[] }, wanted: string) => {
        if (!ctx.permissions.includes(wanted)) throw new PermissionError(wanted);
    },
    checkAnyPermissionWithContext: (ctx: { permissions: string[] }, wanted: string[]) => {
        if (!wanted.some((permission) => ctx.permissions.includes(permission))) throw new PermissionError(wanted.join(" or "));
    },
}));
vi.mock("next/headers", () => ({ headers: async () => { throw new Error("outside a request"); } }));

const work = vi.fn(async (_call: unknown): Promise<Response> => Response.json({ success: true }));
const send = serveRoutes((app) => {
    apiRoute(app, {
        method: "POST", url: "/api/probe/:id/parts/:part", requires: [PERMISSIONS.JOBS.WRITE, PERMISSIONS.JOBS.EXECUTE], failure: "The probe failed", invalid: "Send a name",
        query: z.object({ tag: z.array(z.string()), limit: z.coerce.number().default(5) }), body: z.object({ name: z.string() }),
        handler: async ({ params, query, body }) => work({ id: params.id, part: params.part, query, body }),
    });
    apiRoute(app, { method: "GET", url: "/api/probe/mine", signedIn: "the own one", failure: "No", handler: async ({ ctx }) => Response.json({ who: ctx.userId }) });
    apiRoute(app, { method: "GET", url: "/api/probe/all", open: "a probe", failure: "No", handler: async ({ ctx }) => Response.json({ ctx, agent: (await requestHeaders()).get("x-probe") }) });
});
const post = (url = "/api/probe/a%2Fb/parts/2?tag=x&tag=y", body: unknown = { name: "n" }, headers?: Record<string, string>) => send("POST", url, { body, headers });
const signedIn = (...permissions: string[]) => getAuthContext.mockResolvedValue({ userId: "manu", permissions });

beforeEach(() => {
    vi.clearAllMocks();
    work.mockImplementation(async () => Response.json({ success: true }));
    signedIn(PERMISSIONS.JOBS.EXECUTE);
});

describe("a route of the API", () => {
    it("hands over the params, the query and the body as they fit, whatever content type the body had", async () => {
        for (const headers of [undefined, { "content-type": "application/x-www-form-urlencoded" }]) expect((await post(undefined, `{"name":"n"}`, headers)).status).toBe(200);
        expect(work).toHaveBeenCalledTimes(2);
        expect(work).toHaveBeenLastCalledWith({ id: "a/b", part: "2", query: { tag: ["x", "y"], limit: 5 }, body: { name: "n" } });
    });

    it("asks for the login first, then for the right, and only then looks at the request", async () => {
        getAuthContext.mockResolvedValue(null);
        expect((await post("/api/probe/1/parts/2?limit=x", "{broken")).status).toBe(401);
        signedIn(PERMISSIONS.JOBS.READ);
        const refused = await post("/api/probe/1/parts/2?limit=x", "{broken");
        expect(refused.status).toBe(403);
        expect((await refused.json()).error).toContain("jobs:write or jobs:execute");
        signedIn(PERMISSIONS.JOBS.WRITE);
        expect(await (await post("/api/probe/1/parts/2?limit=x")).json()).toEqual({ success: false, error: "Send a name", message: "Send a name" });
        for (const body of ["{broken", "", { name: 1 }]) expect((await post(undefined, body)).status).toBe(400);
        expect(work).not.toHaveBeenCalled();
    });

    it("answers a refusal of a service with its sentence and anything else with a fixed one", async () => {
        work.mockRejectedValueOnce(new NotFoundError("Job", "1"));
        expect((await post()).status).toBe(404);
        work.mockRejectedValueOnce(new Error("secret path /data"));
        const broken = await post();
        expect(broken.status).toBe(500);
        expect(await broken.json()).toEqual({ success: false, error: "The probe failed", message: "The probe failed" });
    });

    it("lets everyone with a login in, or everyone, when it says so", async () => {
        signedIn();
        expect(await (await send("GET", "/api/probe/mine")).json()).toEqual({ who: "manu" });
        getAuthContext.mockClear();
        expect(await (await send("GET", "/api/probe/all", { headers: { "x-probe": "1" } })).json()).toEqual({ ctx: null, agent: "1" });
        expect(getAuthContext).not.toHaveBeenCalled();
    });
});
