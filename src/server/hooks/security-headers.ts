import type { FastifyReply, FastifyRequest } from "fastify";

import { CONTENT_SECURITY_POLICY } from "@/lib/server/security-headers";
import { requestPath } from "../request-path";
import { socketProtocol } from "../web";

/** The static files, which carry no security headers, count for no rate limit and are never logged. */
const STATIC_PATHS = ["/_next/static", "/_next/image", "/favicon.ico", "/uploads/"];

export function isStaticFile(path: string): boolean {
    return STATIC_PATHS.some((prefix) => path.startsWith(prefix));
}

/**
 * Sets the security headers of every answer but the static files. On the raw response, since
 * Next.js writes its answers there itself, past the headers Fastify would send.
 */
export async function securityHeaders(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (isStaticFile(requestPath(request.raw.url ?? "/"))) return;
    const response = reply.raw;
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), browsing-topics=()");

    // A request that arrived over HTTPS, directly or through a reverse proxy, keeps to HTTPS from now on.
    const protocol = request.headers["x-forwarded-proto"] || socketProtocol(request.raw);
    if (protocol === "https") response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
}
