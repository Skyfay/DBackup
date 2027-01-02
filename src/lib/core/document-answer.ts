/**
 * What the server writes into the document, so the first page shows without asking for it: the
 * answer of the frame, of the login page or of an invitation, as JSON no browser runs.
 */

export const DOCUMENT_ANSWER_ID = "dbackup-answer";

export interface DocumentAnswer {
    /** The name of its address under `/api/app/pages`. */
    name: string;
    answer: unknown;
}
