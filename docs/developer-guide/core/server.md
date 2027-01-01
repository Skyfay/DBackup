# The Server

Every request reaches a [Fastify](https://fastify.dev) app under `src/server/` first. It answers its own routes and hands everything else to Next.js, which runs in the same process. Routes move from `src/app/api` to `src/server/routes` step by step.

```
custom-server.ts         The image and pnpm start: TLS, port, signals
server/dev.ts            pnpm dev: plain HTTP, next free port, hot reload
server/dev-loader.ts     Loads src/server through Vite and again after a change
server/address-step.ts   Writes the address of the client into its header
src/server/
├── app.ts               Builds the app and holds the start of the process
├── request-path.ts      The path the checks go by, one spelling for every address
├── web.ts               From a request of Node to a standard Request
├── next-scope.ts        Hands what is left to Next.js
├── hooks/               What every request passes, in this order
│   ├── security-headers.ts
│   ├── body-limit.ts
│   ├── gate.ts          Rate limits, cross-site check, redirect to the login page, API log
│   └── request-scope.ts The headers of the request for its handler
└── routes/              health.ts, auth.ts
scripts/build-server.mjs Bundles src/server to server/app.mjs, part of pnpm build
```

## What a Request Passes

1. `custom-server.ts` or `server/dev.ts` takes the connection and sets the [address of the client](./rate-limiting.md#the-address-of-a-client).
2. The hooks set the security headers, limit the body and decide whether the request goes on. They apply to the requests of Next.js too, so there is no `proxy.ts` in the app. Static files under `/_next/static` pass without headers and limits.
3. A route of `src/server/routes` answers, or `next-scope.ts` passes the request on with its body unread.

The checks go by `requestPath()`, which decodes the address and resolves dot segments and repeated slashes. A check that compares the raw address could be passed with another spelling of it.

A body is cut off with 413 once 11 MB of it were read, a megabyte above the largest upload, with or without a `Content-Length`. A route that refuses a body by its length answers itself before that. Without that limit the sign-in, open to anyone, would take a body of any size.

## Adding a Route

- Register it in `src/server/routes`, with its method and address written out. It has a row in the permission matrix under the name it would have in Next.js, see `tests/CLAUDE.md`, so one that moves keeps its row.
- Check the permission first, as in a route of Next.js. `getAuthContext`, `requestHeaders()` and the tenant filter work inside a handler, since `request-scope.ts` runs it with the headers of its request.
- A handler may return an object, or a standard `Response`.
- A route that reads the body itself goes into a scope with `leaveBodyUnread` and takes `webRequest(request)`.
- Answer a failure with a fixed sentence. What a handler throws is logged and answered with 500 without its message.
- A route in Fastify wins over one in Next.js, a wildcard included. `tests/unit/server/app.test.ts` fails when one takes a route that still lives in `src/app/api`.

The lint guards for routes look at `src/server` as well: permissions, error details, the 401 answer, no Prisma client and no Next.js.

## Development and Production

`pnpm dev` loads `src/server` from source. A change there or in a service it uses counts within a second, without a restart, and one that does not load leaves the last version running. Pages reload through Next.js as before. The scheduler and the queue keep the code they started with until `pnpm dev` restarts.

The build bundles `src/server` and everything it imports to one file, `server/app.mjs`, beside the standalone build of Next.js. So the server holds its own copy of each module, and state that both share goes through `processState`, see `src/CLAUDE.md`. In the bundle `next/headers` is replaced by `src/server/no-next-headers.ts`.

## Start and Stop

`start()` runs `startServer()` from `src/lib/server/startup.ts` once Next.js is ready and before the first request is taken: recovery, the scheduler and the checks at start. On a signal the server takes no more connections, and `src/lib/server/shutdown.ts` ends the process once the running backups and restores are done.
