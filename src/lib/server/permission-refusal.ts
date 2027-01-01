/**
 * The answer of an error written for the user, which every route of the API gives through
 * `apiRoute`. Anything else is a failure of DBackup, whose words stay in the log.
 */

import { ConflictError, NotFoundError, PermissionError, ValidationError } from "@/lib/logging/errors";

/** The status `serviceRefusal` answers an error with, null for an error that is no refusal. */
export function refusalStatus(error: unknown): 400 | 403 | 404 | 409 | null {
    if (error instanceof PermissionError) return 403;
    if (error instanceof ValidationError) return 400;
    if (error instanceof NotFoundError) return 404;
    if (error instanceof ConflictError) return 409;
    return null;
}

/**
 * Turns a refusal into its answer with its own sentence: 403 for a missing right, 400 for what the
 * caller has to fix, like a host its tenant may not reach, 404 for a record that is gone and 409
 * for a conflict, like a run that still waits. Null for anything else.
 */
export function serviceRefusal(error: unknown): Response | null {
    const status = refusalStatus(error);
    if (!status) return null;
    const message = (error as Error).message;
    // Both shapes, since the clients read `error` or `message`.
    return Response.json({ success: false, error: message, message }, { status });
}
