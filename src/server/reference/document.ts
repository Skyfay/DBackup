/** Puts the OpenAPI document together, out of the routes of the server and what this folder says about them. */

import { z } from "zod";

import type { RouteFacts } from "../api-route";
import type { Answer, FieldNote, RouteNote } from "./describe";
import { INTRO, SECURITY, TAGS } from "./intro";
import { ErrorAnswer } from "./schemas/common";

type Json = Record<string, unknown>;

/** A route of the server. */
export interface ServedRoute extends RouteFacts {
    method: string;
    /** The address without `/api`, like `/jobs/:id`. */
    url: string;
}

const USUAL: Record<number, { name: string; text: string }> = {
    400: { name: "BadRequest", text: "The request is not valid" },
    401: { name: "Unauthorized", text: "Missing, invalid, disabled, or expired credentials" },
    403: { name: "Forbidden", text: "Valid credentials but insufficient permissions" },
    404: { name: "NotFound", text: "Resource not found" },
};

const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** A text as one block, without the indentation it has in the code. */
function dedented(text: string): string {
    const lines = text.replace(/^\n/, "").trimEnd().split("\n");
    const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length));
    return lines.map((line) => line.slice(indent)).join("\n");
}

/** Leaves out what only says how Zod works, and points at the components of the document. */
function tidy(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(tidy);
    if (!isJson(value)) return value;
    const out: Json = {};
    for (const [key, one] of Object.entries(value)) {
        if (key === "$schema" || key === "$defs" || key === "id" || key === "propertyNames") continue;
        if ((key === "maximum" || key === "minimum") && Math.abs(one as number) === Number.MAX_SAFE_INTEGER) continue;
        // A field too many fails the tests, a client has to live with new ones.
        if (key === "additionalProperties" && one === false) continue;
        if (key === "pattern" && value.format) continue;
        if (key === "additionalProperties" && isJson(one) && Object.keys(one).length === 0) out[key] = true;
        else if (key === "$ref") out[key] = String(one).replace("#/$defs/", "#/components/schemas/");
        else if (key === "description") out[key] = dedented(String(one));
        // The names of fields are no keywords.
        else if (key === "properties") out[key] = Object.fromEntries(Object.entries(one as Json).map(([name, field]) => [name, tidy(field)]));
        else if (key === "example" || key === "default" || key === "enum") out[key] = one;
        else out[key] = tidy(one);
    }
    return out;
}

/** Turns schemas into JSON Schema and keeps the ones with an id as components. */
class Schemas {
    readonly components: Json = {};

    json(schema: z.ZodType, io: "input" | "output"): Json {
        const made = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Json;
        for (const [name, one] of Object.entries((made.$defs as Json | undefined) ?? {})) this.components[name] = tidy(one);
        const id = z.globalRegistry.get(schema)?.id;
        if (!id) return tidy(made) as Json;
        this.components[id] ??= tidy(made);
        return { $ref: `#/components/schemas/${id}` };
    }
}

/** The fields of a request a client may leave out although Zod lists them as required: one with a default, and a list of a query. */
function optionalOnes(schema: Json, isQuery: boolean): void {
    if (!Array.isArray(schema.required)) return;
    const properties = schema.properties as Record<string, Json>;
    const required = schema.required.filter((name) => !("default" in properties[name]) && !(isQuery && properties[name].type === "array"));
    if (required.length) schema.required = required;
    else delete schema.required;
}

/** A schema and the choices it offers, like the array of one that may also be null. */
const branchesOf = (schema: Json): Json[] => [schema, ...(["anyOf", "oneOf"] as const).flatMap((key) => (schema[key] as Json[] | undefined) ?? [])];

/** The places a path like `assignments[].database` leads to, one in every choice that has it. */
function placesOf(schema: Json, path: string): { in: Json; name: string }[] {
    const [first, ...rest] = path.split(".");
    const name = first.replace("[]", "");
    return branchesOf(schema).flatMap((branch) => {
        const properties = branch.properties as Record<string, Json> | undefined;
        if (!properties || !(name in properties)) return [];
        if (!rest.length) return [{ in: properties, name }];
        const inner = first === name ? [properties[name]] : branchesOf(properties[name]).flatMap(({ items }) => (items ? [items as Json] : []));
        return inner.flatMap((one) => placesOf(one, rest.join(".")));
    });
}

function addNotes(route: string, schema: Json, notes: Readonly<Record<string, FieldNote>>, schemas: Schemas): void {
    for (const [path, note] of Object.entries(notes)) {
        const places = placesOf(schema, path);
        if (!places.length) throw new Error(`${route}: the reference describes ${path}, which the route does not take`);
        for (const place of places) {
            if (note === false) delete place.in[place.name];
            else if (note instanceof z.ZodType) place.in[place.name] = schemas.json(note, "input");
            else place.in[place.name] = tidy({ ...(place.in[place.name] as Json), ...(typeof note === "string" ? { description: note } : note) });
        }
    }
}

function queryOf(route: string, { query }: ServedRoute, note: RouteNote, schemas: Schemas): Json[] {
    if (!query) return [];
    const schema = schemas.json(query, "input");
    optionalOnes(schema, true);
    addNotes(route, schema, note.query ?? {}, schemas);
    const required = note.required ?? (schema.required as string[] | undefined) ?? [];
    return Object.entries(schema.properties as Record<string, Json>).map(([name, { description, ...field }]) => ({
        name, in: "query",
        ...(required.includes(name) ? { required: true } : {}),
        ...(description ? { description } : {}),
        schema: field,
        ...(field.type === "array" ? { style: "form", explode: true } : {}),
    }));
}

function bodyOf(route: string, { body }: ServedRoute, note: RouteNote, schemas: Schemas): Json | undefined {
    if (note.form) return { required: true, content: { "multipart/form-data": { schema: schemas.json(note.form, "input") } } };
    if (!body) return undefined;
    const schema = schemas.json(note.body instanceof z.ZodType ? note.body : body, "input");
    if (note.body && !(note.body instanceof z.ZodType)) addNotes(route, schema, note.body, schemas);
    if (note.required) schema.required = [...note.required];
    return { required: note.body instanceof z.ZodType || !body.safeParse(undefined).success, content: { "application/json": { schema, ...(note.example ? { example: note.example } : {}) } } };
}

function answerOf(status: number, answer: Answer | string | true, schemas: Schemas): Json {
    const usual = USUAL[status];
    if (answer === true) {
        if (!usual) throw new Error(`There is no usual text for ${status}`);
        return { $ref: `#/components/responses/${usual.name}` };
    }
    const { text, schema, file, headers }: Answer = typeof answer === "string" ? { text: answer } : answer;
    const content = {
        ...Object.fromEntries([file ?? []].flat().map((type) => [type, { schema: { type: "string", format: "binary" } }])),
        ...(schema || !file ? { "application/json": { schema: schemas.json(schema ?? ErrorAnswer, "output") } } : {}),
    };
    return {
        description: dedented(text),
        ...(headers ? { headers: Object.fromEntries(Object.entries(headers).map(([name, description]) => [name, { description, schema: { type: "string" } }])) } : {}),
        content,
    };
}

/** The answers every route of its kind gives, unless its note says more about one. */
function usualAnswers(route: ServedRoute, note: RouteNote): RouteNote["answers"] {
    const answers: Record<number, true> = {};
    if (route.body || note.form) answers[400] = true;
    if (!route.open) answers[401] = true;
    if (route.requires || route.sessionOnly || note.access) answers[403] = true;
    return answers;
}

/** Who gets in, as the last paragraph of the text. */
function accessOf({ requires }: ServedRoute, { access }: RouteNote): string {
    const text = access ?? [requires ?? []].flat().map((right) => `\`${right}\``).join(" or ");
    return text && `**Required permission:** ${text}`;
}

function operationOf(route: string, served: ServedRoute, note: RouteNote, schemas: Schemas): Json {
    const text = [note.text && dedented(note.text), accessOf(served, note)].filter(Boolean).join("\n\n");
    const params = [...served.url.matchAll(/:(\w+)/g)].map(([, name]) => {
        const description = note.params?.[name] ?? (name === "id" ? "Resource ID" : undefined);
        if (!description) throw new Error(`${route}: the reference does not say what ${name} is`);
        return { name, in: "path", required: true, schema: { type: "string" }, description };
    });
    const parameters = [...params, ...queryOf(route, served, note, schemas)];
    const requestBody = bodyOf(route, served, note, schemas);
    const answers = Object.entries({ ...usualAnswers(served, note), ...note.answers });
    return {
        tags: [note.tag],
        summary: note.title,
        ...(text ? { description: text } : {}),
        operationId: note.id,
        security: served.open ? [] : served.sessionOnly ? [{ SessionAuth: [] }] : [{ BearerAuth: [] }, { SessionAuth: [] }],
        ...(parameters.length ? { parameters } : {}),
        ...(requestBody ? { requestBody } : {}),
        responses: Object.fromEntries(answers.map(([status, answer]) => [status, answerOf(Number(status), answer, schemas)])),
    };
}

/** The document. The routes follow the order of the notes, and every note needs its route. */
export function openApiDocument(version: string, served: ReadonlyMap<string, ServedRoute>, notes: Readonly<Record<string, RouteNote>>): Json {
    const schemas = new Schemas();
    const responses = Object.fromEntries(Object.entries(USUAL).map(([status, { name, text }]) => [name, answerOf(Number(status), text, schemas)]));
    const paths: Record<string, Json> = {};
    for (const [route, note] of Object.entries(notes)) {
        const one = served.get(route);
        if (!one) throw new Error(`The reference describes ${route}, which the server does not have`);
        (paths[one.url.replace(/:(\w+)/g, "{$1}")] ??= {})[one.method.toLowerCase()] = operationOf(route, one, note, schemas);
    }
    const { info, ...rest } = INTRO;
    return {
        openapi: "3.1.0",
        info: { ...info, version, description: dedented(info.description) },
        ...rest,
        tags: Object.entries(TAGS).map(([name, description]) => ({ name, description })),
        paths,
        components: { securitySchemes: SECURITY, responses, schemas: Object.fromEntries(Object.entries(schemas.components).sort(([a], [b]) => a.localeCompare(b))) },
    };
}
