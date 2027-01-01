/**
 * The API reference tells what the routes take. Its text is written by hand in
 * `api-docs/openapi.yaml`, and this holds it against the code: every route is described there or
 * named below as one of the app alone, and its query and its body have the fields, the choices
 * and the required fields of the Zod schema that checks the request. The answers are not checked.
 */

import * as fs from "fs";
import * as path from "path";
import Fastify from "fastify";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

import { serverRoutes } from "@/server/routes";

vi.mock("@/lib/auth", () => ({ auth: {} }));

type Json = Record<string, unknown>;

interface Operation {
    parameters?: Json[];
    requestBody?: { content?: Record<string, { schema?: Json }> };
}

interface Served {
    query?: z.ZodObject;
    body?: z.ZodType;
}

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

/** The actions of the pages, whose addresses are the names of functions. */
const ACTION = /^POST \/app\//;

/** Where the reference and the schema of a route differ on purpose, with why. */
const KNOWN: Record<string, string> = {
    "GET /storage/{}/download: token is not described": "only the page collects a prepared file with it",
    "POST /adapters: metadata is not described": "the form stores what it found out itself",
    "POST /adapters: sshHostKey is not described": "the form hands over the key it tested",
    "PUT /adapters/{}: metadata is not described": "the form stores what it found out itself",
    "PUT /adapters/{}: sshHostKey is not described": "the form hands over the key it tested",
    "POST /storage/{}/restore: scope has other choices": "the reference names `all`, which the route reads from every other value",
    "GET /tenants/{}/logo: v is not read": "it only makes the answer cacheable",
};

const reference = parse(fs.readFileSync(path.resolve(__dirname, "../../../api-docs/openapi.yaml"), "utf-8")) as { paths: Record<string, Json> };

/** What a `$ref` points at, or the value itself. */
function resolved(value: Json): Json {
    if (typeof value.$ref !== "string") return value;
    return resolved(value.$ref.slice(2).split("/").reduce<unknown>((at, key) => (at as Json)[key], reference) as Json);
}

/** One address for both notations, without the names of its params. */
const nameless = (url: string) => url.replace(/^\/api/, "").replace(/:\w+|\{\w+\}/g, "{}");

/** The fields of a schema by their path, each with its choices. One that says nothing about its fields is `open`. */
function fieldsOf(given: Json, at = "", found = new Map<string, { choices: string[]; open: boolean }>()) {
    const schema = resolved(given);
    const parts = ["allOf", "anyOf", "oneOf"].flatMap((key) => (schema[key] as Json[] | undefined) ?? []);
    const properties = Object.entries((schema.properties as Record<string, Json> | undefined) ?? {});
    const own = found.get(at) ?? { choices: [], open: false };
    own.choices.push(...((schema.enum as unknown[] | undefined) ?? ("const" in schema ? [schema.const] : [])).filter((one) => one !== null).map(String));
    if (!parts.length && !properties.length && !schema.items && (!schema.type || schema.type === "object")) own.open = true;
    found.set(at, own);
    for (const part of parts) fieldsOf(part, at, found);
    if (schema.items) fieldsOf(schema.items as Json, `${at}[]`, found);
    for (const [name, field] of properties) fieldsOf(field, at ? `${at}.${name}` : name, found);
    return found;
}

/** Whether a field lies below one whose content the schema leaves open. */
const belowOpen = (field: string, fields: ReturnType<typeof fieldsOf>) => [...fields].some(([at, { open }]) => open && at !== "" && (field.startsWith(`${at}.`) || field.startsWith(`${at}[`)));

/** The fields a request cannot leave out, asked from the schema itself. */
function neededBy(schema: z.ZodType, empty: Json): string[] {
    const parsed = schema.safeParse(empty);
    return parsed.success ? [] : [...new Set(parsed.error.issues.filter(({ path: at }) => at.length === 1).map(({ path: at }) => String(at[0])))];
}

/** What the reference and the schema say differently. */
function differences(described: Json, schema: z.ZodType, empty: Json = {}): string[] {
    const told = fieldsOf(described);
    const read = fieldsOf(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Json);
    // A route that takes its body as it comes checks it in the service, the schema says nothing then.
    if (read.get("")?.open) return [];
    const isBoolean = (choices: string[]) => [...choices].sort().join() === "false,true";
    return [
        ...[...told.keys()].filter((field) => !read.has(field) && !belowOpen(field, read)).map((field) => `${field} is not read`),
        ...[...read.keys()].filter((field) => !told.has(field) && !belowOpen(field, told)).map((field) => `${field} is not described`),
        ...[...read].filter(([field, { choices }]) => {
            const other = told.get(field);
            return other && choices.length > 0 && !isBoolean(choices) && [...new Set(choices)].sort().join() !== [...new Set(other.choices)].sort().join();
        }).map(([field]) => `${field} has other choices`),
        ...neededBy(schema, empty).filter((field) => told.has(field) && !((resolved(described).required as string[] | undefined) ?? []).includes(field)).map((field) => `${field} is required`),
    ];
}

const served = new Map<string, Served>();
const described = new Map<string, Operation>();

beforeAll(async () => {
    const app = Fastify();
    app.addHook("onRoute", ({ method, url, config }) => {
        for (const one of [method].flat()) if (one !== "HEAD" && !url.includes("*")) served.set(`${one} ${nameless(url)}`, config ?? {});
    });
    serverRoutes(app);
    await app.ready();
    for (const [url, operations] of Object.entries(reference.paths)) {
        for (const [method, operation] of Object.entries(operations)) if (method !== "parameters") described.set(`${method.toUpperCase()} ${nameless(url)}`, operation as Operation);
    }
});

describe("the API reference", () => {
    it("describes every route that is not for the app alone", () => {
        const expected = [...served.keys()].filter((route) => !described.has(route) && !ACTION.test(route));
        expect(expected.sort()).toEqual([...ONLY_FOR_THE_APP].sort());
    });

    it("describes no route that is gone", () => {
        expect([...described.keys()].filter((route) => !served.has(route))).toEqual([]);
    });

    it("has the fields, the choices and the required fields of every query and body", () => {
        const found: string[] = [];
        for (const [route, { parameters = [], requestBody }] of described) {
            const { query = z.object({}), body } = served.get(route) ?? {};
            const inQuery = parameters.map(resolved).filter((one) => one.in === "query");
            const asObject = { type: "object", properties: Object.fromEntries(inQuery.map((one) => [one.name, one.schema])), required: inQuery.filter((one) => one.required).map((one) => one.name) };
            const lists = Object.fromEntries(Object.entries(query.shape).filter(([, field]) => field instanceof z.ZodArray).map(([name]) => [name, []]));
            const names = [...Object.keys(asObject.properties), ...Object.keys(query.shape)];
            if (names.length) found.push(...(Object.keys(query.shape).length ? differences(asObject, query, lists) : Object.keys(asObject.properties).map((name) => `${name} is not read`)).map((one) => `${route}: ${one}`));

            const json = requestBody?.content?.["application/json"]?.schema;
            if (json && body) found.push(...differences(json, body).map((one) => `${route}: ${one}`));
            else if (json) found.push(`${route}: the route names no body`);
            else if (body) found.push(`${route}: the body is not described`);
        }
        expect(found.sort()).toEqual(Object.keys(KNOWN).sort());
    });

    it("notices a field that is missing, one nobody reads, other choices and a required field", () => {
        const schema = z.object({ name: z.string(), kind: z.enum(["a", "b"]), more: z.object({ path: z.string() }).optional() });
        const same = { type: "object", required: ["name", "kind"], properties: { name: { type: "string" }, kind: { enum: ["a", "b"] }, more: { type: "object", properties: { path: {} } } } };
        expect(differences(same, schema)).toEqual([]);
        expect(differences({ type: "object", required: ["kind"], properties: { name: {}, kind: { enum: ["a"] }, old: { type: "string" }, more: { type: "object", properties: { other: { type: "string" } } } } }, schema))
            .toEqual(["old is not read", "more.other is not read", "more.path is not described", "kind has other choices", "name is required"]);
    });
});
