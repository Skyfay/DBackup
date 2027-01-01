/**
 * Stands in for `next/headers` in the bundle of the server beside Next.js, which has no request of Next.js to ask
 * about. Its own requests carry their headers, see `src/lib/server/request-headers.ts`, so this is
 * reached only outside a request and throws there as Next.js does. Set as an alias in
 * `scripts/build-server.mjs`.
 */
export async function headers(): Promise<never> {
    throw new Error("The headers of a request were asked for outside a request");
}
