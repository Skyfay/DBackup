// @vitest-environment node
/**
 * Every route of the API and every action of the pages checks a permission before it reads anything, or
 * is one of the few entry points that are open on purpose. The tenant filter only narrows a query to
 * the tenant of the request, it never asks whether the caller may read that tenant's records at all.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../../src");
const ACTIONS = path.join(SRC, "server/actions");
const SERVER = path.join(SRC, "server");

/** The calls that decide whether a caller may go on. */
const GUARD = /\b(checkPermissionWithContext|checkAnyPermissionWithContext|checkPermission|checkPlatformAdmin|hasPermissionWithContext|getUserPermissions|hasPermission|tenantRouteAccess|assertMayReadFormConfig|seesConnectionType)\s*\(/;

/** The routes registered without `apiRoute`, which asks each of its routes who gets in, that check no permission, each with why, as the file and the address. */
const OPEN_SERVER_ROUTES: Record<string, string> = {
    "routes/auth.ts /api/auth/*": "the endpoints of better-auth, guarded by its hooks",
    "routes/health.ts /api/health": "Docker health check, public",
    "routes/documents.ts /*": "the pages of the browser and their files, a page of the dashboard looks for the viewer itself",
    "routes/actions.ts /api/app/${module}/${name}": "each action checks itself, see the actions below",
};

/** Every route a source registers with Fastify: its address, or ? for a computed one, and its text up to the next one. */
function serverRoutesOf(code: string): { url: string; text: string }[] {
    const starts = [...code.matchAll(/(?<!Promise)\.(?:get|post|put|patch|delete|head|options|all|route)\s*(?:<[^(]*>)?\(\s*(?=["'`{\w])/g)];
    return starts.map((start, index) => {
        const text = code.slice(start.index, starts[index + 1]?.index);
        const url = /^\.\w+\s*(?:<[^(]*>)?\(\s*["'`]([^"'`]+)["'`]/.exec(text)?.[1] ?? (text.startsWith(".route") ? /\burl:\s*["'`]([^"'`]+)["'`]/.exec(text)?.[1] : undefined) ?? "?";
        return { url, text };
    }).filter(({ url, text }) => url.startsWith("/") || /^\.(?:all|route)/.test(text));
}

function files(dir: string, match: (name: string) => boolean): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return files(full, match);
        return match(entry.name) ? [full] : [];
    });
}

/** The top level functions of a file by name, with their text up to the next one. */
function functionsOf(code: string): Map<string, string> {
    const starts = [...code.matchAll(/^(?:export )?(?:async )?function (\w+)|^(?:export )?const (\w+)\s*=\s*(?:async\s*)?\(/gm)];
    return new Map(starts.map((start, index) => [
        start[1] ?? start[2],
        code.slice(start.index, index + 1 < starts.length ? starts[index + 1].index : code.length),
    ]));
}

/** Where a function, or a helper of the same file it calls, checks first, -1 for never. */
function guardAt(name: string, functions: Map<string, string>, seen = new Set<string>()): number {
    const body = functions.get(name);
    if (body === undefined || seen.has(name)) return -1;
    seen.add(name);
    const direct = body.search(GUARD);
    let best = direct;
    for (const helper of functions.keys()) {
        if (helper === name) continue;
        const call = body.search(new RegExp(`\\b${helper}\\s*\\(`));
        if (call >= 0 && guardAt(helper, functions, seen) >= 0 && (best < 0 || call < best)) best = call;
    }
    return best;
}

describe("the routes of src/server", () => {
    const found = files(SERVER, (name) => name.endsWith(".ts")).flatMap((file) => {
        const code = fs.readFileSync(file, "utf8");
        return serverRoutesOf(code).map(({ url, text }) => ({ key: `${path.relative(SERVER, file)} ${url}`, guarded: GUARD.test(text) }));
    });

    it("check a permission in every handler, or are open on purpose", () => {
        const unguarded = found.filter((route) => !route.guarded && !(route.key in OPEN_SERVER_ROUTES)).map((route) => route.key);
        expect(unguarded, "Check a permission first, or add the route to OPEN_SERVER_ROUTES with the reason it is open").toEqual([]);
        expect(Object.keys(OPEN_SERVER_ROUTES).filter((key) => !found.some((route) => route.key === key && !route.guarded))).toEqual([]);
    });

    it("are found however they are registered", () => {
        const routes = serverRoutesOf(`
            app.get("/api/a", async () => 1);
            app.post<{ Body: string }>("/api/b", async () => { await checkPermissionWithContext(ctx, X); });
            app.route({ method: ["GET"], url: "/api/c", handler });
            headers.get("x-not-a-route");
            byId.get(id);
            await Promise.all(rows.map(read));
            apiRoute(app, { method: "GET", url: "/api/d" });
        `);
        expect(routes.map(({ url, text }) => [url, GUARD.test(text)])).toEqual([["/api/a", false], ["/api/b", true], ["/api/c", false]]);
    });
});

describe("the actions of the pages", () => {
    it("check a permission in every exported action, or say why it needs none", () => {
        const unguarded = files(ACTIONS, (name) => name.endsWith(".ts") && name !== "index.ts").flatMap((file) => {
            const code = fs.readFileSync(file, "utf8");
            const functions = functionsOf(code);
            return [...code.matchAll(/^export async function (\w+)/gm)].flatMap((match) => {
                const before = code.slice(0, match.index).trimEnd();
                const doc = before.endsWith("*/") ? before.slice(before.lastIndexOf("/**")) : "";
                if (doc.includes("@no-permission-required")) return [];
                return guardAt(match[1], functions) >= 0 ? [] : [`${path.relative(ACTIONS, file)} ${match[1]}`];
            });
        });
        expect(unguarded, "Call checkPermission first, or annotate the action with @no-permission-required and the reason").toEqual([]);
    });
});
