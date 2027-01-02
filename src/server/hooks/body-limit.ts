import type { FastifyReply, FastifyRequest } from "fastify";

import { CONFIG_UPLOAD_MAX_BYTES } from "@/lib/core/config-upload";

/**
 * How much of a body anything may read, a megabyte above the largest upload, the 10 MB of a
 * configuration backup. Without this limit a sign-in, open to anyone, would take a body of any size.
 */
export const MAX_BODY_BYTES = CONFIG_UPLOAD_MAX_BYTES + 1024 * 1024;

/** How long the rest of a refused body is taken and dropped before the connection closes. */
const DROP_REST_MS = 5000;

const SENTENCE = "The request is too large";
const TOO_LARGE = JSON.stringify({ success: false, error: SENTENCE, message: SENTENCE });

/**
 * Ends a request with 413 once more than `MAX_BODY_BYTES` of its body was read, with or without a
 * `Content-Length`. Node pushes each piece of a body into the request, so counting there works for
 * whoever reads it, and reads nothing itself. A route that refuses a body by its
 * length, like the restore of a configuration backup, answers with its own sentence before that.
 *
 * The connection stays open until the client sent the rest, for `DROP_REST_MS` at most. Closing it
 * while pieces still arrive resets it, and a client then loses the answer it has not read yet.
 */
export async function bodyLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const raw = request.raw;
    const push = raw.push.bind(raw);
    let received = 0;
    raw.push = (chunk: Buffer | null, encoding?: BufferEncoding) => {
        received += chunk?.length ?? 0;
        // Once the answer is out Node drops the rest itself, so the client gets to read the answer.
        if (received <= MAX_BODY_BYTES || reply.raw.writableEnded) return push(chunk, encoding);

        // Whoever reads the body gets an error and never an end, which would pass a part off as the whole.
        const stop = () => raw.destroy(new Error("The body of the request is too large"));
        if (reply.raw.headersSent) {
            raw.push = () => false;
            stop();
            return false;
        }
        // The whole answer goes out now and ends with the body. Once it ends Node may close the connection.
        reply.hijack();
        const finish = () => reply.raw.end(stop);
        const late = setTimeout(finish, DROP_REST_MS);
        raw.once("close", () => clearTimeout(late));
        raw.push = (rest: Buffer | null) => {
            if (rest === null) finish();
            return true;
        };
        reply.raw.writeHead(413, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(TOO_LARGE) });
        reply.raw.write(TOO_LARGE);
        return true;
    };
}
