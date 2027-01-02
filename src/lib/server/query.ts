import { z } from "zod";

/** Whether a field takes a list, looked at below what makes it optional. */
function takesList(field: unknown): boolean {
    if (field instanceof z.ZodArray) return true;
    if (field instanceof z.ZodOptional || field instanceof z.ZodDefault || field instanceof z.ZodCatch) return takesList(field.unwrap());
    return false;
}

/**
 * The query of a request by a schema, null when it does not fit. A field that takes a list gets
 * every value of its name, any other the first one. An empty value counts as not given, as a form
 * without a choice sends it.
 */
export function readQuery<Schema extends z.ZodObject>(schema: Schema, params: URLSearchParams): z.output<Schema> | null {
    const raw = Object.fromEntries(Object.entries(schema.shape).map(([name, field]) => [name, takesList(field) ? params.getAll(name) : params.get(name) || undefined]));
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : null;
}
