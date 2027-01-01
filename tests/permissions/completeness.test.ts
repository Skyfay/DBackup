// @vitest-environment node
/**
 * The matrix against the source: every API route and every Server Action has its row, no row
 * outlives its entry point, and nothing is written in a form the search would miss.
 */
import { describe, expect, it, vi } from "vitest";
import { createServerApp } from "@/server/app";
import { NEXT_ROUTES_UNDER_AUTH } from "@/server/next-scope";
import { INPUTS } from "./inputs";
import { isInput } from "./inputs/types";
import { entryPoints, hiddenForms, readSources, routePath, type Sources } from "./inventory";
import { MATRIX } from "./matrix";
import { rowsOf } from "./matrix/types";

vi.mock("@/lib/auth", () => ({ auth: {} }));
vi.mock("@/lib/prisma", () => ({ default: {} }));

const sources = readSources();
const keys = entryPoints(sources).map((entry) => entry.key);
const rows = Object.values(MATRIX).flatMap((area) => Object.entries(area));

describe("the permission matrix and the app", () => {
    it("has a row for every API route and every Server Action", () => {
        const known = new Set(rows.map(([key]) => key));
        expect(keys.filter((key) => !known.has(key)), "add a row in tests/permissions/matrix, see the guide in tests/CLAUDE.md").toEqual([]);
    });

    it("has no row for an entry point that is gone, and none twice", () => {
        const found = new Set(keys);
        expect(rows.map(([key]) => key).filter((key) => !found.has(key))).toEqual([]);
        expect(rows.map(([key]) => key).filter((key, index, all) => all.indexOf(key) !== index)).toEqual([]);
    });

    it("gives an input to every case of a row and to nothing else", () => {
        const cases = new Map(rows.map(([key, value]) => [key, rowsOf(value).map(([name]) => name)]));
        const problems = [
            ...Object.entries(INPUTS).flatMap(([key, value]) => {
                const wanted = cases.get(key);
                if (!wanted) return [`${key} has an input but no row`];
                const given = isInput(value) ? [""] : Object.keys(value);
                return given.filter((name) => !wanted.includes(name)).map((name) => `${key} has an input for the case "${name}" but no row`);
            }),
            ...[...cases].flatMap(([key, names]) => {
                const value = INPUTS[key];
                return names.filter((name) => name && !(value && !isInput(value) && name in value)).map((name) => `${key} has no input for the case "${name}"`);
            }),
        ];
        expect(problems).toEqual([]);
    });

    it("finds every route and action, none is written in a form it does not read", () => {
        expect(hiddenForms(sources)).toEqual([]);
    });

    it("finds every route the server really has", async () => {
        const { routes, close } = await createServerApp(async () => undefined);
        await close();
        const handedOn = new Set([...NEXT_ROUTES_UNDER_AUTH, "/*"]);
        const gets = new Set(routes.filter(({ method }) => method === "GET").map(({ url }) => url));
        // Fastify answers a HEAD beside every GET, with the same handler.
        const own = routes.filter(({ method, url }) => !handedOn.has(url) && !(method === "HEAD" && gets.has(url)));
        const found = entryPoints(sources).filter(({ onServer }) => onServer).map(({ key }) => key);
        expect(own.map(({ method, url }) => `${method} /api/${routePath(url)}`).sort(), "register a route in src/server/routes, with its method and address written out").toEqual(found.sort());
    });
});

describe("the search for entry points", () => {
    const of = (file: string, code: string): Sources => new Map([[file, code]]);

    it("reads handlers and actions written as a function or a constant", () => {
        expect(entryPoints(of("app/api/probe/[id]/route.ts", "export async function GET() {}\nexport const POST = withAuth(async () => {});\nexport const dynamic = 'force-dynamic';")).map(({ key }) => key))
            .toEqual(["GET /api/probe/[id]", "POST /api/probe/[id]"]);
        expect(entryPoints(of("app/actions/probe.ts", `"use server";\nexport async function save() {}\nasync function helper() {}`)).map(({ key }) => key)).toEqual(["probe.ts save"]);
    });

    it("reads the routes of the server under the name they would have in Next.js", () => {
        expect(entryPoints(of("server/routes/probe.ts", `app.get<Query>("/api/probe/:id", read);\napp.route({ method: ["PUT", "DELETE"], url: "/api/probe/*", handler });\nheaders.get("x-probe");`)).map(({ key }) => key))
            .toEqual(["DELETE /api/probe/[...all]", "GET /api/probe/[id]", "PUT /api/probe/[...all]"]);
    });

    it.each([
        ["a route outside app/api", "app/dashboard/export/route.ts", "export async function GET() {}"],
        ["a route in another kind of file", "app/api/probe/route.tsx", "export async function GET() {}"],
        ["a route of the pages folder", "pages/api/probe.ts", "export default function handler() {}"],
        ["a handler from a list of exports", "app/api/probe/route.ts", "async function GET() {}\nexport { GET };"],
        ["a handler passed on from another file", "app/api/probe/route.ts", `export * from "./handlers";`],
        ["handlers taken out of an object", "app/api/probe/route.ts", "export const { GET, POST } = handlers();"],
        ["an action outside app/actions", "services/probe.ts", `"use server";\nexport async function save() {}`],
        ["an action inside a component", "app/dashboard/page.tsx", `export default function Page() { async function save() { "use server"; await write(); } return null; }`],
        ["an action as the default export", "app/actions/probe.ts", `"use server";\nexport default async function save() {}`],
        ["an action as a constant", "app/actions/probe.ts", `"use server";\nexport const save = async () => {};`],
        ["a helper among the actions", "app/actions/probe.ts", "export function label() {}"],
    ])("refuses %s", (_what, file, code) => {
        expect(hiddenForms(of(file, code))).not.toEqual([]);
    });
});
