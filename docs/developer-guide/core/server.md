# The Server

DBackup is one [Fastify](https://fastify.dev) app under `src/server/`. It answers the API, the data of the pages and their actions, and hands out the documents and files of the pages, which render in the browser.

```
custom-server.ts         The image and pnpm start: TLS, port, signals
server/dev.ts            pnpm dev: plain HTTP, next free port, hot reload
server/dev-loader.ts     Loads src/server through Vite and again after a change, hands out src/client
server/address-step.ts   Writes the address of the client into its header
src/server/
├── app.ts               Builds the app and holds the start of the process
├── request-path.ts      The path the checks go by, one spelling for every address
├── web.ts               From a request of Node to a standard Request
├── document.ts          The HTML around the pages
├── client-files.ts      The files of the browser build
├── hooks/               What every request passes, in this order
│   ├── security-headers.ts
│   ├── body-limit.ts
│   ├── gate.ts          Rate limits, cross-site check, redirect to the login page, API log
│   └── request-scope.ts The headers of the request for its handler
├── api-route.ts         How a route of the API is written
├── actions/             What the pages change and ask for, a file per area
├── pages/               What each page shows
└── routes/              The routes of the API, a file per area
src/client/
├── main.tsx             Starts the pages in the browser
├── router.tsx           Which component answers which address
└── navigation.ts        How a component moves between pages and reads the address
src/lib/core/pages.ts    The addresses of the pages, their titles and the addresses they had before
vite.config.mts          Builds src/client to dist/client, part of pnpm build
scripts/build-server.mjs Bundles src/server to server/app.mjs, part of pnpm build
```

## What a Request Passes

1. `custom-server.ts` or `server/dev.ts` takes the connection and sets the [address of the client](./rate-limiting.md#the-address-of-a-client).
2. The hooks set the security headers, limit the body and decide whether the request goes on. The files of the browser build under `/assets` pass without headers and limits.
3. A route of `src/server/routes` answers. What none takes ends in `routes/documents.ts`, as a file of the pages, a document or a 404.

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

## The API Reference

The reference on [api.dbackup.app](https://api.dbackup.app) and under `/docs/api` of every instance is made from the routes. `pnpm api:reference` writes `api-docs/openapi.yaml`, and the tests fail while that file is not the one the code makes.

The address, the right, the query and the body with their choices, limits and required fields come from `apiRoute`. What the code cannot tell is in `src/server/reference`, one file for each file of routes:

```typescript
"DELETE /jobs/:id": {
    tag: "Jobs",
    id: "deleteJob",
    title: "Delete Job",
    query: { permanently: "`true` skips Recently deleted." },
    answers: {
        200: { text: "Job deleted", schema: SuccessResponse },
        404: true,
    },
},
```

- `answers` holds the Zod schema of what the route answers. The schemas are in `src/server/reference/schemas`, and one with `.meta({ id })` becomes a component of the document.
- 401, 403 and, for a route with a body, 400 need no entry. `true` stands for the usual text of a status.
- The tests of the permissions and of the tenants hold every answer they get against its schema. A field the schema does not name fails them, so a new field is described before it leaves DBackup.
- A field only the pages send is `false`, which keeps it out of the reference.
- A route only the pages call gets no text but a line in the list of `tests/unit/server/api-reference.test.ts`.
- Nothing the server runs imports the folder, so the texts are not in its bundle.
- `public/openapi.yaml`, which an instance shows, is a copy `pnpm dev` and `pnpm build` make. It is not in the repository.

## Pages

Every address of a page is answered with the same small document. It carries the title, the tags that start the browser build and what the first page shows as JSON, so the page need not ask for it. Everything a user sees is rendered in the browser. The security headers allow no inline script but the one that sets the theme, by its hash.

`src/client/router.tsx` then opens the page. Each page is a file of its own in the build, loaded when it opens or ahead of that once the first page is done. A page has its address and title in `src/lib/core/pages.ts` and its component in `PAGES` of the router, and the types ask for both. An address a page had before goes into `MOVES`, which the server and the router follow.

A page asks for what it shows once it opens, at `GET /api/app/pages/<name>`. Like the actions these addresses are not part of the public API, and they refuse an API key. Three files make what it shows:

```typescript
// src/server/pages/vault.ts, what it shows
export async function vaultPage(viewer: Viewer) {
    if (viewer.allTenants) return { pickTenant: true as const };
    return { props: { counts: await getVaultCounts(), canWrite: viewer.permissions.includes(PERMISSIONS.CREDENTIALS.WRITE) } };
}

// src/server/routes/pages.ts, who gets in
apiRoute(app, {
    method: "GET",
    url: "/api/app/pages/vault",
    requires: PERMISSIONS.VAULT.READ,
    sessionOnly: true,
    failure: FAILURE,
    handler: pageHandler(vaultPage),
});

// src/components/pages/vault-page.tsx, how it looks
export function VaultPage() {
    return (
        <DashboardPage<typeof vaultPage> name="vault" loading={<VaultLoading />}>
            {(props) => <VaultClient {...props} />}
        </DashboardPage>
    );
}
```

- The function answers `props`, `goTo` with the address to open instead, or `pickTenant` for a page of one tenant that is opened in All tenants.
- Everything in `props` reaches the browser, shown or not.
- Without a login the browser goes to the login page, without the right to the Overview. Someone who works in no tenant goes to the Overview too, unless the route says `withoutTenant`.
- The answer names where the session works now. When another tab switched the tenant, the page shows nothing of it until the frame around it followed.
- A page is read anew each time it opens, when `pagesChanged()` says that something changed, and on a clock where it uses `useReadPageAgain()`. What it shows stays while it reads, and when a later read fails.
- The frame with the sidebar (`pages/shell.ts`), the login page and the page of an invitation come with the document, so they show without waiting, and are read again like the others.
- A component moves with `useRouter()` or `Link` from `src/client` and reads the address with `usePathname()` and `useSearchParams()`. Both go by the address as text.

## Actions

What a page changes goes through an action, an async function exported by a file in `src/server/actions`. It is called at `POST /api/app/<file>/<name>`, like `/api/app/auth/user/createUser`. Those addresses follow the names in the code, so they are not part of the public API, take no API key and count for no API limit.

```typescript
// src/server/actions/storage/lock.ts, on the server
export async function lockBackup(destinationId: string, file: string) {
    const viewer = await checkPermission(PERMISSIONS.STORAGE.DELETE);
    // Zod validation, one call of a service, the audit entry
    return { success: true };
}

// src/client/actions/storage/lock.ts, what a component imports
const { change } = remoteActions<typeof actions>("storage/lock");
export const lockBackup = change("lockBackup");
```

- A new action needs its line in `src/client/actions`, a new file also one in `src/server/actions/index.ts`. `tests/unit/server/actions.test.ts` compares both sides.
- `change` has the page and the frame read their data again once the action worked, `call` is for one that only reads.
- The arguments and the result travel as JSON. A date arrives as its ISO text, which the types of the browser say with `Sent<...>`. A file is sent as its text.
- The arguments come from the browser whatever the types say, so the action checks who calls and what it got. A refusal is part of the result or thrown with one of the errors in `src/lib/logging/errors.ts`. Anything else thrown is logged and answered with a fixed sentence.
- Everything a file exports as a function is served, so a helper stays unexported.
- An action takes a megabyte at most. A larger upload gets a route of its own.
- A cookie is set with `setResponseCookie`.

The lint guards for routes look at `src/server` as well: permissions, error details, the 401 answer and no Prisma client.

## Development and Production

`pnpm dev` loads `src/server` from source. A change there or in a service it uses counts within a second, without a restart, and one that does not load leaves the last version running. A change of a component shows in the open page through Vite. The scheduler and the queue keep the code they started with until `pnpm dev` restarts.

`pnpm build` makes two things. Vite writes the browser side to `dist/client`, with a compressed copy beside every text file and a manifest that names the files. Then `src/server` and everything it imports becomes one file, `server/app.mjs`. Beside both the image holds the generated Prisma client with its engine and no other packages for the app.

A module of Node that gets into the browser side ends the build, which mostly means that a component imports code of the server.

## Start and Stop

`start()` runs `startServer()` from `src/lib/server/startup.ts` before the first request is taken: recovery, the scheduler and the checks at start. On a signal the server takes no more connections, and `src/lib/server/shutdown.ts` ends the process once the running backups and restores are done.
