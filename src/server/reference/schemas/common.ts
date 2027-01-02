import { z } from "zod";

import { object } from "../describe";

export const ErrorAnswer = object({
    success: z.literal(false),
    error: z.string().meta({ example: "Human-readable error message" }),
    message: z.string().describe("The same sentence as `error`"),
}).meta({ id: "Error" });

/** What is wrong with the fields of a body, as `z.flattenError` tells it. */
export const FieldErrors = object({
    formErrors: z.array(z.string()).describe("What is wrong with the body as a whole"),
    fieldErrors: z.record(z.string(), z.array(z.string())).describe("What is wrong with a field, by its name"),
}).meta({ id: "FieldErrors" });

/** The answer of every route that opens a backup whose key DBackup does not have. */
export const KeyRequiredAnswer = ErrorAnswer.extend({
    code: z.literal("ENCRYPTION_KEY_REQUIRED"),
    profileId: z.string().optional().describe("The encryption profile the backup names"),
}).meta({ id: "KeyRequired" });

export const KEY_REQUIRED = { text: "The backup is encrypted with a key DBackup does not have", schema: KeyRequiredAnswer };

export const SuccessResponse = object({ success: z.boolean(), message: z.string().optional() }).meta({ id: "SuccessResponse" });

export const BulkResponse = object({
    success: z.boolean(),
    message: z.string().meta({ description: "One-line summary, for example \"8 of 10 jobs deleted\".", example: "8 of 10 jobs deleted" }),
    data: object({
        succeeded: z.array(z.string()).describe("Ids (or paths, for storage) that were processed."),
        failed: z.array(object({
            id: z.string().describe("Identifier of the row that failed. A record id, or a file path for storage."),
            name: z.string().optional().describe("Human-readable label, when one is known."),
            error: z.string().describe("Why this record was not processed."),
        })),
    }),
}).meta({ id: "BulkResponse", description: `
    Outcome of an action applied to several records.

    \`success\` describes the request, not the records. It is \`true\` whenever the request
    was handled, including when every record failed - the per-record verdicts live in
    \`data\`. Only authentication, permission, validation and unexpected server errors
    produce \`success: false\` with a 4xx or 5xx status.
` });
