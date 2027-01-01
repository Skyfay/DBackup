/**
 * The API reference in `api-docs/openapi.yaml` is made from the routes of the server and the texts
 * in `src/server/reference`. This holds the file against both: it is the one the code makes now,
 * and every route is described or named below as one of the app alone. What a route answers is held
 * against its description by `tests/permissions/exact-rights.test.ts` and
 * `tests/unit/tenant/api-route-sweep.test.ts`.
 */

import * as fs from "fs";
import * as path from "path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

import { CREDENTIAL_SCHEMAS } from "@/lib/core/credentials";
import { ROUTE_NOTES } from "@/server/reference";
import { object } from "@/server/reference/describe";
import { openApiDocument, type ServedRoute } from "@/server/reference/document";
import { referenceFile, servedRoutes } from "@/server/reference/file";

vi.mock("@/lib/auth", () => ({ auth: {} }));

/** Routes the pages of DBackup call, which may change with them. They are not part of the public API. */
const ONLY_FOR_THE_APP = [
    "POST /adapters/browse-location", "GET /adapters/{}/browse", "GET /adapters/{}/details", "GET /adapters/{}/volumes", "GET /adapters/{}/volumes/sizes",
    "GET /adapters/dropbox/callback", "GET /adapters/google-drive/callback", "GET /adapters/onedrive/callback",
    "GET /api-keys", "GET /api-keys/{}", "GET /audit", "GET /audit/{}", "GET /audit/export", "GET /audit/timeline",
    "GET /auth/error/error", "GET /auth/sso-link-callback", "GET /avatar/{}", "GET /login-image",
    "POST /databases/read", "GET /databases/runs", "GET /databases/servers", "GET /databases/servers/{}", "GET /databases/servers/{}/versions",
    "GET /groups/{}", "GET /history/{}", "GET /history/attention", "GET /history/runs/{}",
    "POST /settings/config-backup/restore", "POST /settings/config-backup/restore/apply", "POST /settings/config-backup/restore/destination",
    "GET /settings/database/download", "POST /settings/database/download",
    "GET /settings/login-image", "POST /settings/login-image", "DELETE /settings/login-image", "POST /setup/restore", "POST /setup/restore/apply",
    "POST /storage/{}/browse-archive", "POST /storage/{}/check-path", "POST /storage/{}/download",
    "GET /storage/explorer/backup", "GET /storage/explorer/execution", "GET /storage/explorer/plan", "POST /storage/explorer/refresh", "GET /storage/explorer/runs",
    "GET /storage/verify-copies", "POST /storage/verify-copies",
    "GET /system/filesystem", "POST /system/filesystem/dropbox", "POST /system/filesystem/google-drive", "POST /system/filesystem/onedrive", "POST /system/filesystem/remote", "GET /system/timezone",
    "GET /templates", "POST /user/avatar", "DELETE /user/avatar", "GET /user/preferences", "GET /users/{}", "GET /vault/credentials", "GET /vault/keys",
];

const ROOT = path.resolve(__dirname, "../../..");

interface Document {
    components: { schemas: Record<string, { properties?: object }> };
}

let served: Map<string, ServedRoute>;
let made: string;

beforeAll(async () => {
    served = await servedRoutes();
    made = await referenceFile();
});

/** Every `$ref` of a document. */
function refsOf(value: unknown): string[] {
    if (!value || typeof value !== "object") return [];
    return Object.entries(value).flatMap(([key, one]) => key === "$ref" ? [String(one)] : refsOf(one));
}

describe("the API reference", () => {
    it("is the one the routes make now", () => {
        const file = fs.readFileSync(path.join(ROOT, "api-docs/openapi.yaml"), "utf-8");
        expect(file === made, "api-docs/openapi.yaml is out of date, run `pnpm api:reference`").toBe(true);
    });

    it("has its version in the one line the release flow sets", () => {
        const { versionFiles } = JSON.parse(fs.readFileSync(path.join(ROOT, ".github/release.json"), "utf-8")) as { versionFiles: (string | { path: string; pattern: string })[] };
        const own = versionFiles.find((one) => typeof one === "object" && one.path === "api-docs/openapi.yaml") as { pattern: string };
        expect(made.match(new RegExp(own.pattern, "gm"))).toHaveLength(1);
    });

    it("describes every route that is not for the app alone", () => {
        const silent = [...served.keys()].filter((route) => !(route in ROUTE_NOTES)).map((route) => route.replace(/:\w+/g, "{}"));
        expect(silent.sort()).toEqual([...ONLY_FOR_THE_APP].sort());
    });

    it("refuses a text about a route that is gone and one about a field nobody reads", () => {
        const answers = { 200: { text: "Gone", schema: object({ success: z.boolean() }) } };
        const gone = { tag: "Jobs" as const, id: "gone", title: "Gone", answers };
        expect(() => openApiDocument("1.0.0", served, { ...ROUTE_NOTES, "GET /gone": gone })).toThrow("GET /gone");
        const jobs = { ...ROUTE_NOTES["POST /jobs/bulk"], body: { colour: "The colour of the jobs" } };
        expect(() => openApiDocument("1.0.0", served, { ...ROUTE_NOTES, "POST /jobs/bulk": jobs })).toThrow("colour");
    });

    it("names every right a route asks for where a text of its own says who gets in", () => {
        const silent = Object.entries(ROUTE_NOTES).flatMap(([route, { access }]) => {
            const { requires } = served.get(route) ?? {};
            return access && requires ? [requires].flat().filter((right) => !access.includes(right)).map((right) => `${route}: ${right}`) : [];
        });
        expect(silent).toEqual([]);
    });

    it("gives every route an id of its own and points only at what it holds", () => {
        const ids = Object.values(ROUTE_NOTES).map(({ id }) => id);
        expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
        const document = parse(made) as Document;
        const at = (ref: string) => ref.slice(2).split("/").reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], document);
        expect([...new Set(refsOf(document))].filter((ref) => !at(ref))).toEqual([]);
    });

    it("describes the secret of every kind of saved login", () => {
        const { components } = parse(made) as Document;
        const fields = (shape: object) => Object.keys(shape).sort().join();
        const described = Object.entries(components.schemas).filter(([name]) => name.endsWith("Data") && name !== "CredentialData").map(([, { properties }]) => fields(properties ?? {}));
        // A new key pair is made on the way in, so its choice is in a request and never saved.
        const saved = Object.entries(CREDENTIAL_SCHEMAS).map(([type, schema]) => fields({ ...(schema as unknown as { shape: object }).shape, ...(type === "SSH_KEY" ? { generate: true } : {}) }));
        expect(described.sort()).toEqual(saved.sort());
    });

    it("stays out of the server, which has no use for its texts", () => {
        const own = path.join("server", "reference");
        const files = fs.readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf-8" }).filter((file) => /\.tsx?$/.test(file) && !file.startsWith(own));
        expect(files.filter((file) => /from ["'][^"']*server\/reference|from ["']\.{1,2}\/reference/.test(fs.readFileSync(path.join(ROOT, "src", file), "utf-8")))).toEqual([]);
    });
});
