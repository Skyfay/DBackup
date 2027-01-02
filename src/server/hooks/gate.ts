import type { FastifyReply, FastifyRequest } from "fastify";

import { loginHref } from "@/lib/auth/sign-in-target";
import { CLIENT_ADDRESS_HEADER, addressHeaderSet, clientAddress, rateLimitKey } from "@/lib/core/client-address";
import { logger } from "@/lib/logging/logger";
import { getApiLimiter, getAuthLimiter, getMutationLimiter } from "@/lib/rate-limit";
import { CROSS_SITE_REFUSED, carriesSession, isCrossSiteRequest } from "@/lib/server/cross-site";
import { requestPath, withoutHost } from "../request-path";
import { webHeaders } from "../web";
import { isStaticFile } from "./security-headers";

const log = logger.child({ module: "Server" });

/** API requests that are not logged, since they come all the time. What the pages call says itself what failed. */
const SILENT_PATHS = ["/api/health", "/api/auth/get-session", "/api/app/"];

/** An address for the log, with its first two parts only. */
function anonymizeIp(ip: string): string {
    if (ip === "127.0.0.1" || ip === "::1") return ip;
    const parts = ip.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`;
    return ip.split(":").slice(0, 2).join(":") + ":x";
}

/** The limiter a request counts against, null for none. */
function limiterOf(method: string, path: string) {
    if (path.startsWith("/api/auth/sign-in")) return { name: "auth", limiter: getAuthLimiter() };
    // The actions of an invitation, which make accounts without a session.
    if (path.startsWith("/api/app/tenant/invitation/accept")) return { name: "auth", limiter: getAuthLimiter() };
    // What the pages call is no part of the API the limits are for: one page asks many of them.
    if (!path.startsWith("/api/") || path.startsWith("/api/app/")) return null;
    if (method === "GET" || method === "HEAD") return { name: "api", limiter: getApiLimiter() };
    return { name: "mutation", limiter: getMutationLimiter() };
}

/**
 * Runs before every request but the static files, whoever answers it: the rate limits, the check
 * for cross-site requests, the redirect of a dashboard page without a session and the log of the API.
 */
export async function gate(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> {
    // Without the server in front a value there came from the client, so nobody gets to read it.
    if (!addressHeaderSet()) delete request.raw.headers[CLIENT_ADDRESS_HEADER];

    const method = request.raw.method ?? "GET";
    const url = request.raw.url ?? "/";
    const path = requestPath(url);
    if (isStaticFile(path)) return;

    const headers = webHeaders(request.raw);
    // Set by the server from the socket and a trusted proxy, never by the client itself.
    const ip = clientAddress(headers) ?? "127.0.0.1";

    const counted = limiterOf(method, path);
    if (counted) {
        try {
            await counted.limiter.consume(rateLimitKey(ip));
        } catch {
            log.warn("Rate limit exceeded", { ip: anonymizeIp(ip), path, method, limiter: counted.name });
            return reply.code(429).type("text/plain;charset=UTF-8").send("Too Many Requests");
        }
    }

    // A change through an API route signed in by the session cookie comes from DBackup itself, see cross-site.ts.
    if (isCrossSiteRequest(method, path, headers)) {
        log.warn("Cross-site request refused", { ip: anonymizeIp(ip), path, method, site: headers.get("sec-fetch-site") ?? undefined });
        return reply.code(403).send({ success: false, error: CROSS_SITE_REFUSED, message: CROSS_SITE_REFUSED });
    }

    // The check that counts is the one of the layout, which reads the session. The login page leads
    // back to the page asked for once someone signed in.
    if (path.startsWith("/dashboard") && !carriesSession(headers.get("cookie"))) {
        return reply.redirect(loginHref(withoutHost(url)), 307);
    }

    if (path.startsWith("/api/") && !SILENT_PATHS.some((silent) => path.startsWith(silent))) {
        const started = Date.now();
        reply.raw.once("close", () => {
            log.info("API request", { method, path, status: reply.raw.statusCode, duration: `${Date.now() - started}ms`, ip: anonymizeIp(ip) });
        });
    }
}
