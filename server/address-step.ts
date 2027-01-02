/**
 * The step every request takes before the app sees it, in the image and under `pnpm dev`: the
 * address of its client goes into the header the app reads, see server/client-address.ts.
 *
 * Compiled with custom-server.ts by tsconfig.server.json, so it imports nothing of the app.
 */

import type { IncomingMessage } from "node:http";

import { CLIENT_ADDRESS_HEADER, CUSTOM_SERVER_MARK, clientAddressOf, defaultTrustNotice, proxyHeaderFrom, trustedProxiesFrom } from "./client-address";

/**
 * Reads the trusted proxies once and says which ones count. Call it before the app loads, which
 * trusts the header from then on. Throws on an entry with a typo, so the server stops instead of
 * trusting the wrong proxies.
 */
export function createAddressStep(): (req: IncomingMessage) => void {
  const setting = process.env.TRUSTED_PROXIES;
  const trustedProxies = trustedProxiesFrom(setting);
  const proxyHeader = proxyHeaderFrom(process.env.TRUSTED_PROXY_HEADER);
  // The line of the first forwarded header that counts by the default alone.
  const trustNotice = defaultTrustNotice(setting, trustedProxies, proxyHeader);
  console.log(`[Server] ${proxyHeader === "x-real-ip" ? "X-Real-IP" : "X-Forwarded-For"} counts from: ${setting?.trim() || "loopback (the default)"}`);
  process.env[CUSTOM_SERVER_MARK] = "1";

  return (req) => {
    const peer = req.socket.remoteAddress;
    const forwardedFor = req.headers["x-forwarded-for"];
    const realIp = req.headers["x-real-ip"];
    const notice = trustNotice(peer, forwardedFor, realIp);
    if (notice) console.warn(`[Server] ${notice}`);
    // The app reads the address of the client from here only. A value the client sent is replaced.
    req.headers[CLIENT_ADDRESS_HEADER] = clientAddressOf(peer, forwardedFor, realIp, trustedProxies, proxyHeader);
  };
}
