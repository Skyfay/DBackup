# The Server

Every request reaches a [Fastify](https://fastify.dev) app under `src/server/` first. It answers the API and hands everything else, the pages and the Server Actions, to Next.js, which runs in the same process.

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
├── api-route.ts         How a route of the API is written
└── routes/              The routes of the API, a file per area
scripts/build-server.mjs Bundles src/server to server/app.mjs, part of pnpm build
```

## What a Request Passes

1. `custom-server.ts` or `server/dev.ts` takes the connection and sets the [address of the client](./rate-limiting.md#the-address-of-a-client).
2. The hooks set the security headers, limit the body and decide whether the request goes on. They apply to the requests of Next.js too, so there is no `proxy.ts` in the app. Static files under `/_next/static` pass without headers and limits.
3. A route of `src/server/routes` answers, or `next-scope.ts` passes the request on with its body unread.

The checks go by `requestPath()`, which decodes the address and resolves dot segments and repeated slashes. A check that compares the raw address could be passed with another spelling of it.

A body is cut off with 413 once 11 MB of it were read, a megabyte above the largest upload, with or without a `Content-Length`. A route that refuses a body by its length answers itself before that. Without that limit the sign-in, open to anyone, would take a body of any size.

## Adding a Route

Routes live in `src/server/routes`, a file per area, and are listed in `routes/index.ts`. Each is written with `apiRoute`:

```typescript
apiRoute(app, {
    method: "GET",
    url: "/api/audit/:id",
    requires: PERMISSIONS.AUDIT.READ,
    failure: "The entry could not be loaded",
    handler: async ({ ctx, params }) => {
        const data = await getAuditEntryDetails(params.id, await logViewOf(ctx));
        return data ? Response.json({ success: true, data }) : refuse(404, "The entry is no longer in the audit log");
    },
});
```

- It says who gets in: `requires` with a right or a list of which any one is enough, `signedIn` with why no single right is asked for, or `open` with why it needs no login. Without one of them it does not compile. A right that depends on what is asked is checked in the handler with `checkPermissionWithContext(ctx, ...)`.
- `query` and `body` are Zod schemas. A name of the query that takes a list may repeat. The body is read as JSON whatever content type it was sent with. What does not fit is answered with 400 and the sentence in `invalid`.
- A request without a login gets 401, one without the right 403, and only then the query and the body are read.
- A request that did not work is answered with its sentence as `error` and as `message`.
- `readBody` reads the body inside the handler, for a route that decides who may do what to a record before it looks at the body.
- What the handler throws is answered by `serviceRefusal` when it is a refusal written for the user. Anything else goes to the log, and the answer is 500 with the sentence in `failure`. With `showsAdapterErrors` the words of a database server or a storage are shown instead.
- `gone` is the sentence of the 404 when a service finds no record, in place of its own. A function makes it from what is missing.
- A backup whose key is missing answers 422 with `code: "ENCRYPTION_KEY_REQUIRED"` on every route, and the page asks for the key.
- `BackupPathSchema` is the path of a backup in a query or a body. It refuses one that leaves the destination.
- A GET answers a HEAD too, with its status and headers and without its body.
- Write the method and the address out. The permission matrix finds the route by them, see `tests/CLAUDE.md`.
- A test calls it with `serveRoutes` from `tests/unit/server/serve-routes.ts`, or with `listenTo` when it reads a download bit by bit.
- Next.js serves no routes. A `route.ts` under `src/app` fails `tests/permissions/completeness.test.ts`.

The lint guards for routes look at `src/server` as well: permissions, error details, the 401 answer, no Prisma client and no Next.js.

## Development and Production

`pnpm dev` loads `src/server` from source. A change there or in a service it uses counts within a second, without a restart, and one that does not load leaves the last version running. Pages reload through Next.js as before. The scheduler and the queue keep the code they started with until `pnpm dev` restarts.

The build bundles `src/server` and everything it imports to one file, `server/app.mjs`, beside the standalone build of Next.js. So the server holds its own copy of each module, and state that both share goes through `processState`, see `src/CLAUDE.md`. In the bundle `next/headers` is replaced by `src/server/no-next-headers.ts`.

## Start and Stop

`start()` runs `startServer()` from `src/lib/server/startup.ts` once Next.js is ready and before the first request is taken: recovery, the scheduler and the checks at start. On a signal the server takes no more connections, and `src/lib/server/shutdown.ts` ends the process once the running backups and restores are done.
