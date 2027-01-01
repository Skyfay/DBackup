import type { FastifyReply, FastifyRequest } from "fastify";

import { CONFIG_UPLOAD_MAX_BYTES } from "@/lib/core/config-upload";

/**
 * How much of a body anything may read, a megabyte above the largest upload, the 10 MB of a
 * configuration backup. Without this limit a sign-in, open to anyone, would take a body of any size.
 */
export const MAX_BODY_BYTES = CONFIG_UPLOAD_MAX_BYTES + 1024 * 1024;

const SENTENCE = "The request is too large";
const TOO_LARGE = JSON.stringify({ success: false, error: SENTENCE, message: SENTENCE });

/**
 * Ends a request with 413 once more than `MAX_BODY_BYTES` of its body was read, with or without a
 * `Content-Length`. Node pushes each piece of a body into the request, so counting there works for
 * whoever reads it, also for Next.js, and reads nothing itself. A route that refuses a body by its
 * length, like the restore of a configuration backup, answers with its own sentence before that.
 */
export async function bodyLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const raw = request.raw;
    const push = raw.push.bind(raw);
    let received = 0;
    raw.push = (chunk: Buffer | null, encoding?: BufferEncoding) => {
        received += chunk?.length ?? 0;
        // Once the answer is out Node drops the rest itself, so the client gets to read the answer.
        if (received <= MAX_BODY_BYTES || reply.raw.writableEnded) return push(chunk, encoding);
        // The pieces that arrived already are dropped.
        raw.push = () => false;
        const stop = () => raw.destroy(new Error("The body of the request is too large"));
        if (reply.raw.headersSent) {
            stop();
        } else {
            reply.raw.writeHead(413, { "Content-Type": "application/json", Connection: "close" });
            reply.raw.end(TOO_LARGE, stop);
        }
        return false;
    };
}
