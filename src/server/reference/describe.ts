/**
 * What the API reference says about a route beyond what the route says itself. The address, who
 * gets in, the fields of the query and the body with their choices and limits come from the route,
 * the texts and the answers stand here, next to the code that answers.
 *
 * Nothing the server runs imports this folder. `pnpm api:reference` writes `api-docs/openapi.yaml`
 * out of it, and the tests hold that file and every answer of the routes against it.
 */

import { z } from "zod";

import type { TAGS } from "./intro";

/**
 * A field of a query or a body: what it is for, or that with an example and whatever its schema
 * cannot tell, in the words of JSON Schema. False keeps a field only the pages of DBackup send out
 * of the reference.
 */
export type FieldNote = string | false | z.ZodType | Readonly<{ description?: string; example?: unknown; [keyword: string]: unknown }>;

export interface Answer {
    /** When the route answers this. */
    text: string;
    /** The JSON it answers, the usual sentence of an error when there is none. */
    schema?: z.ZodType;
    /** The content types of a file it answers, instead of the JSON or beside it. */
    file?: string | readonly string[];
    /** The headers a client needs to know, each with what it holds. */
    headers?: Readonly<Record<string, string>>;
}

export interface RouteNote {
    tag: keyof typeof TAGS;
    /** The name of the operation, which a generated client calls its function. */
    id: string;
    title: string;
    text?: string;
    /** Who gets in, when the right of the route alone does not say it. */
    access?: string;
    /** The ids in the address, `id` has a text already. */
    params?: Readonly<Record<string, string>>;
    query?: Readonly<Record<string, FieldNote>>;
    /** The fields of the body by their path, like `assignments[].database`, or the schema of a body the service checks instead of the route. */
    body?: Readonly<Record<string, FieldNote>> | z.ZodType;
    /** The fields of the query or the body a request needs, although the schema of the route lets them out. */
    required?: readonly string[];
    /** A whole body, as an example. */
    example?: unknown;
    /** The fields of a form, for a route that takes a file. */
    form?: z.ZodType;
    /** The answers by status. A text is the one of an error, and true stands for the usual text of its status. */
    answers: Readonly<Record<number, Answer | string | true>>;
}

/** The notes of a file, by method and address, like `GET /jobs/:id`. */
export type RouteNotes = Readonly<Record<`${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /${string}`, RouteNote>>;

/** An object of an answer. A field it does not name fails the tests, so nothing leaves DBackup that is not described. */
export const object = z.strictObject;

/** A moment in an answer. */
export const moment = () => z.iso.datetime();

/** The usual answer of a read: whether it worked, and what was read. */
export const found = <Data extends z.ZodType>(data: Data) => object({ success: z.boolean(), data });
