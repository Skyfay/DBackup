import path from "node:path";

/** The target of a request without the host of the absolute form, `GET http://host/path`. */
export function withoutHost(url: string): string {
    const sent = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "");
    return sent.startsWith("/") ? sent : `/${sent}`;
}

/**
 * The path of a request for the checks that go by it, like the rate limits. Decoded, with repeated
 * slashes and dot segments resolved, so no other spelling of an address gets past a check the
 * address itself would meet. The router and Next.js still see the address as it was sent.
 */
export function requestPath(url: string): string {
    let sent = withoutHost(url).split(/[?#]/, 1)[0];
    try {
        sent = decodeURIComponent(sent);
    } catch {
        // No valid encoding. The router answers 400, and the checks go by what was sent.
    }
    return path.posix.normalize(sent.replace(/[\\/]+/g, "/"));
}
