// @vitest-environment node
/**
 * The rights the code names against the matrix. A check behind a case no input reaches is not seen
 * by `exact-rights.test.ts`, its right still stands in the code.
 */
import { describe, expect, it } from "vitest";
import { codeRights } from "./code-rights";
import { entryPoints, readSources } from "./inventory";
import { MATRIX } from "./matrix";
import { rowsOf, type Row, type Variants } from "./matrix/types";

const sources = readSources();
const named = codeRights(sources);
const points = new Map(entryPoints(sources).map((entry) => [entry.key, entry]));

/** What the rows of an entry point leave out of the rights its code names, or explain without need. */
function differences(key: string, value: Row | Variants, rights: readonly string[]): string[] {
    const rows = rowsOf(value).map(([, row]) => row);
    const needed = new Set<string>(rows.flatMap((row) => ("needs" in row ? [...row.needs, ...(row.inAllTenants ?? [])].flat() : [])));
    const explained = new Set(rows.flatMap((row) => Object.keys(row.also ?? {})));
    return [
        ...rights.filter((right) => !needed.has(right) && !explained.has(right)).map((right) => `${key}: the code names ${right}, say in also what it decides, or add a case that needs it`),
        ...[...explained].filter((right) => needed.has(right) || !rights.includes(right)).map((right) => `${key}: take ${right} out of also, ${needed.has(right) ? "a row needs it" : "the code does not name it"}`),
    ];
}

describe("the rights in the code of the entry points", () => {
    it("stand in the matrix, each as needed or with what else it decides", () => {
        const all = Object.values(MATRIX).flatMap((area) => Object.entries(area));
        expect(all.flatMap(([key, value]) => {
            const entry = points.get(key);
            return entry ? differences(key, value, named(entry)) : [];
        })).toEqual([]);
    });

    it("are found in the handler, in helpers of its file and in guards it imports", () => {
        const app = new Map([
            ["lib/auth/guard.ts", `import { PERMISSIONS } from "./permissions"; export const mayClean = (ctx) => check(ctx, PERMISSIONS.STORAGE.DELETE);`],
            ["services/trash.ts", `import { PERMISSIONS } from "@/lib/auth/permissions"; export const PURGE = PERMISSIONS.TENANT_SETTINGS.WRITE; export function purge() { return PERMISSIONS.VAULT.WRITE; }`],
            ["app/api/probe/route.ts", `
                import { mayClean } from "@/lib/auth/guard";
                import { PURGE, purge } from "@/services/trash";
                const WRITE = PERMISSIONS.JOBS.WRITE;
                function helper(ctx) { check(ctx, WRITE); mayClean(ctx); }
                function other(ctx) { check(ctx, PERMISSIONS.USERS.WRITE); }
                export async function POST() { check(ctx, PERMISSIONS.JOBS.READ); helper(ctx); if (may(PURGE)) purge(); }`],
        ]);
        expect(codeRights(app)({ file: "app/api/probe/route.ts", name: "POST" })).toEqual(["jobs:read", "jobs:write", "storage:delete", "tenant-settings:write"]);
    });

    it("fail when the matrix leaves one out or explains one that is gone", () => {
        expect(differences("GET /api/probe", { needs: ["jobs:read"] }, ["jobs:read", "jobs:write"])).toHaveLength(1);
        expect(differences("GET /api/probe", { needs: ["jobs:read"], also: { "jobs:write": "shows the button" } }, ["jobs:read", "jobs:write"])).toEqual([]);
        expect(differences("GET /api/probe", { needs: ["jobs:read"], also: { "jobs:write": "shows the button" } }, ["jobs:read"])).toHaveLength(1);
    });
});
