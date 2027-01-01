# Rate Limiting

The rate limiting system protects the application from abuse by limiting how many requests a client can send within a configurable time window.

## Architecture

The gate in `src/server/hooks/gate.ts` runs before every request, see [The Server](./server.md). It counts each request against one of three limiters and answers 429 once a limit is reached.

```
┌───────────────────────────────────────────────────────┐
│  Server process                                       │
│                                                       │
│  startServer() / saving Settings > Rate limits        │
│      │ reloadRateLimits(): reads SystemSetting        │
│      ▼                                                │
│  limiters of the process (globalThis)                 │
│      ▲                                                │
│      │ getAuthLimiter() / getApiLimiter() / ...       │
│  hooks/gate.ts: consumes a point per request          │
└───────────────────────────────────────────────────────┘
```

The server in front of Next.js holds its own copy of every module it imports. The limiters therefore live on `globalThis` under `Symbol.for("dbackup.rateLimiters")`, not in the module, so the start, the action that saves the limits and the gate share one set of limiters and counters.

## Key Files

```
src/lib/rate-limit/
├── index.ts    → Limiters of the process, config constants, getters (applyRateLimitConfig, RATE_LIMIT_DEFAULTS, RATE_LIMIT_KEYS)
└── server.ts   → Server-only functions: reloadRateLimits(), getRateLimitConfig() (uses Prisma)
src/server/hooks/gate.ts                               → Enforcement: consume limits
src/server/actions/settings/rate-limit-settings.ts        → action: save the limits
src/services/system/rate-limit-settings-service.ts     → Writes the keys and reloads the limiters
src/components/dashboard/settings/rate-limits-part.tsx → The Rate limits part of the Settings page, with the save bar
```

## Rate Limit Module (`src/lib/rate-limit/`)

### Exports

| Export | Context | Description |
| :--- | :--- | :--- |
| `getAuthLimiter()` | Any | Returns the `RateLimiterMemory` instance for auth |
| `getApiLimiter()` | Any | Returns the `RateLimiterMemory` instance for API reads |
| `getMutationLimiter()` | Any | Returns the `RateLimiterMemory` instance for mutations |
| `applyRateLimitConfig(config)` | Any | Rebuilds the limiters whose limit changed, the others keep their counters |
| `reloadRateLimits()` | Server only | Reads DB via Prisma, rebuilds local limiters |
| `getRateLimitConfig()` | Server only | Reads DB and returns config for UI display |
| `RATE_LIMIT_DEFAULTS` | Any | Default values: auth 5/60s, api 100/60s, mutation 20/60s |
| `RATE_LIMIT_KEYS` | Any | SystemSetting key constants |

### Config Flow

1. **Server startup** - `startServer()` calls `reloadRateLimits()` → reads DB → `applyRateLimitConfig()` rebuilds the limiters of the process
2. **Settings change** - the action saves the keys and calls `reloadRateLimits()` again, which the gate counts with from the next request on
3. **Request** - the gate reads the limiters through the getters and consumes one point of the client address

A new `RateLimiterMemory` starts counting from zero, so `applyRateLimitConfig()` keeps a limiter whose points and duration are the ones it already has. Saving one limit leaves the counters of the others alone.

## Which Limiter Counts

`src/server/hooks/gate.ts` picks the limiter by the path and method: `auth` for `/api/auth/sign-in*` and the actions that accept an invitation (`/api/app/tenant/invitation/accept*`), no limiter for the other actions under `/api/app/`, `api` for other `GET` and `HEAD` requests under `/api/`, `mutation` for any other method there.

### The Address of a Client

Every limiter counts per client address, the key `rateLimitKey(clientAddress(headers))` from `src/lib/core/client-address.ts`, which takes an IPv6 address by its `/64` network. `custom-server.ts` works it out from the socket and passes it on, `server/dev.ts` does the same under `pnpm dev`:

1. The step of `server/address-step.ts` calls `clientAddressOf()` of `server/client-address.ts` for every request, with the remote address of the socket, `X-Forwarded-For`, `X-Real-IP`, the proxies of `TRUSTED_PROXIES` and the header of `TRUSTED_PROXY_HEADER`.
2. Only a peer in a trusted network has a forwarded header read, and only the one `TRUSTED_PROXY_HEADER` names, `X-Forwarded-For` by default. A proxy passes on whatever the client sent in the header it does not write, so the other one never counts. `X-Forwarded-For` is read from the right to the first address that is no trusted proxy. The left end is whatever the client wrote and never counts on its own. `X-Real-IP` counts when it holds one address.
3. The result goes into the header `x-dbackup-client-address`, replacing a value the client sent.
4. The gate, the audit log, the sign-in records and better-auth (`advanced.ipAddress.ipAddressHeaders`) read that header only.

Only that step replaces the header, so the app trusts it only while `DBACKUP_CUSTOM_SERVER` is `1`, which the step sets before the app loads. Without it `clientAddress()` answers `null`, every request shares one bucket, and the gate drops a header the client sent before the app and better-auth read it. `next start` and `next dev` run neither the step nor the gate and are not supported, use `pnpm start` and `pnpm dev`. `tests/unit/lint-guards/client-address.test.ts` fails when code under `src/` reads `X-Forwarded-For` or `X-Real-IP` itself.

## Database Storage

Rate limit values are stored in the `SystemSetting` table (key-value store):

| Key | Example Value | Description |
| :--- | :--- | :--- |
| `rateLimit.auth.points` | `5` | Auth: max requests |
| `rateLimit.auth.duration` | `60` | Auth: window in seconds |
| `rateLimit.api.points` | `100` | API read: max requests |
| `rateLimit.api.duration` | `60` | API read: window in seconds |
| `rateLimit.mutation.points` | `20` | Mutation: max requests |
| `rateLimit.mutation.duration` | `60` | Mutation: window in seconds |

If no values exist in the DB, the defaults from `RATE_LIMIT_DEFAULTS` are used.

## Action

The action in `src/server/actions/settings/rate-limit-settings.ts` follows the standard pattern:

```typescript
export async function updateRateLimitSettings(data: RateLimitFormData) {
    const user = await checkPermission(PERMISSIONS.SETTINGS.WRITE);
    // Zod validation → saveRateLimitConfig() ($transaction of upserts, reloadRateLimits()) → audit
}
```

**Reset to defaults** in the part puts the defaults into its fields, which the save bar saves like any other change.

## Adding New Rate Limit Categories

1. Add default values to `RATE_LIMIT_DEFAULTS` in `src/lib/rate-limit/index.ts`
2. Add `SystemSetting` keys to `RATE_LIMIT_KEYS`
3. Add a new `RateLimiterMemory` instance in `freshState()`
4. Add a getter function (e.g., `getNewLimiter()`)
5. Update `rebuildLimiters()` to include the new limiter
6. Add the matching `consume()` call in `src/server/hooks/gate.ts`
7. Add form fields in `src/components/settings/rate-limit-settings.tsx`
8. Add entries in the action schema and upsert logic
