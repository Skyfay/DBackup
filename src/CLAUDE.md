# Backend and Application Logic

Rules for `src/server/`, `src/client/`, `src/services/`, and `src/lib/`. Editing any `.tsx` file means reading [components/CLAUDE.md](components/CLAUDE.md) first. Adapter rules live in [lib/adapters/CLAUDE.md](lib/adapters/CLAUDE.md).

How the systems work is in the developer guide, [docs/developer-guide/](../docs/developer-guide/). This file holds what a change must not break. Read the page a section links before you change that area.

## Layer boundaries

| Layer | Path | Allowed to contain |
| :--- | :--- | :--- |
| Page data | `src/server/pages/**` | What a page shows, from services and by the rights of the viewer. No business logic. |
| Server | `src/server/**` | The Fastify app: the hooks every request passes, the documents and the files of the pages. |
| Actions | `src/server/actions/**` | What the pages call: auth check, Zod validation, one service call. Nothing else. |
| Browser side | `src/client/**` | The router, how a page reads its data and a component calls an action. Only types from `src/server`. |
| API routes | `src/server/routes/**` | Who gets in, Zod validation, service call, response shaping. |
| Services | `src/services/**`, a folder per domain | All business logic. The only layer that owns rules. |
| Adapters | `src/lib/adapters/**` | Protocol-specific I/O behind a shared interface. |

Services do not perform permission checks, that is the caller's job, and never import from `src/server/` or `src/client/`. A page with many parts reads one page model from its service, like `settings-model.ts` or `users-model.ts`.

## The server

Every request passes the hooks of `src/server/hooks/` before a route answers it, see [server.md](../docs/developer-guide/core/server.md). What no route takes is a file of the pages or a document, in `routes/documents.ts`.

- A check by path uses `requestPath()`, never the raw address, which has many spellings.
- A route of the API goes into `src/server/routes` with `apiRoute`, which needs to be told who gets in.
- An action is an exported async function in `src/server/actions`, served at `/api/app/<file>/<name>`, with its counterpart in `src/client/actions`. Every function such a file exports is reachable, so a helper stays unexported.
- A page gets its data from a function in `src/server/pages` with its route in `src/server/routes/pages.ts`. Its address and title stand in `src/lib/core/pages.ts`, its component in `src/client/router.tsx`, see [Pages](../docs/developer-guide/core/server.md#pages).
- Work at start goes into `startServer()`.

## Permissions

Every action and API route checks before it fetches any data. Loading first and checking after is an information leak.

```typescript
// Action
await checkPermission(PERMISSIONS.JOBS.WRITE);  // 1. Auth
const data = UpdateJobSchema.parse(input);      // 2. Zod validation
const job = await jobService.update(id, data);  // 3. Service call
return { success: true, data: job };

// API route, for session cookies and API keys. It answers 401, 403 and 400 itself, in this order.
apiRoute(app, {
    method: "PUT",
    url: "/api/jobs/:id",
    requires: PERMISSIONS.JOBS.WRITE,
    body: UpdateJobSchema,
    failure: "The job could not be saved",
    handler: async ({ params, body }) => Response.json({ success: true, data: await jobService.update(params.id, body) }),
});
```

- Everything in the `props` of a page reaches the browser, shown or not. Its route names the right in `requires`, which leads someone without it to the Overview, and connections are handed over only through `toConnectionChoices`.
- Helpers come from `@/lib/auth/access-control`, constants from `@/lib/auth/permissions`. Mutations use `.WRITE` or `.DELETE`, reads `.READ`.
- Every route, those of the pages included, and every action has a row in the permission matrix under `tests/permissions/matrix/`, which the tests hold the code to. How to add one is in [tests/CLAUDE.md](../tests/CLAUDE.md).
- A self-service action on the caller's own data is annotated `/** @no-permission-required */` with a justification. An intentionally public route says why in `open`.
- A route that starts what only a signed-in person finishes, like an OAuth consent (`oauthStartRefusal`), answers an API key with 403.
- `GET /api/search` searches a kind only while the viewer may open its page. A new kind gets a flag in `SearchScope`, a finder that selects no secret, and rows with `needs` in `components/layout/search-items.ts`.

### Which check a change goes through

A new path that does one of these asks the named function, never a comparison of its own. The reasons are in [tenants.md](../docs/developer-guide/advanced/tenants.md), [config-backup.md](../docs/developer-guide/advanced/config-backup.md) and [api-keys.md](../docs/developer-guide/advanced/api-keys.md).

**Accounts, groups and keys**

| The path | Goes through |
| :--- | :--- |
| Decides who is a platform admin, changes a sign-in provider, or touches the configuration backup or its restore | `checkPlatformAdmin()` or `viewer.isPlatformAdmin`. No permission is enough, and the configuration backup refuses API keys too. |
| Changes an account (password, second factor, sessions, name, email, delete) | `accountRefusal` through `userService.accountRefusalFor`. Lists mark a row the viewer may not change through `accountLock`. |
| Lists accounts by `platform-accounts:*` | `accountsSeenReach` |
| Gives or takes a group | `roleRefusal`. Nobody handles a group that may do more than they may. |
| Makes, changes or gives a platform group | `src/lib/auth/platform-group-caps.ts` |
| Gives someone else a membership | `placementRefusal` |
| Ends a membership | `membershipEndRefusal` and `assertManagersStay` |
| Sets an email | `takenEmailRefusal`, and `emailClaimScope` for a domain another tenant's provider claims. A unique error of the database answers a fixed sentence. |
| Changes an API key | `holdsKey`. Only the owner and a platform admin give a key more or let it run longer, anyone else with `api-keys:write` only takes access away. |
| Sets a password | `authService.createUser` or `setPassword`, whose rules `password-guard.ts` also applies to better-auth's own endpoints. The field shows `PasswordChecklist`. |

**Connections and storage**

| The path | Goes through |
| :--- | :--- |
| Adds, changes, copies, tests or browses a connection to the server DBackup runs on (`hostLocalReason`) | `assertMayReachHost`, `assertMayManageHostLocal` or `assertConfigOffHost`. Only a platform admin with a session in the home tenant passes. |
| Lists the folders or volumes of such a connection that is saved | `HOST_FOLDER_PICKERS`, so members can still pick a folder in a job or restore |
| Creates an SSH key profile that uses the agent of the server | `loginHostReason` |
| Opens a storage connection by its id | `findDestination` or `openDestination`. Only a lookup that may act on a directory source passes `ANY_STORAGE_ROLE`. |
| Writes, locks or deletes a backup by a path the caller names | `assertBackupPath` in the service, `backupPathIssue` in the schema, never an `includes("..")` |
| Reads a backup by its path | `configBackupRefusal`, or `configBackupLinkRefusal` for a link, before anything else |
| Changes a connection, a login or a key, or reveals one | `configBackupTargetRefusal`, since the configuration backup may use it |
| Decrypts a whole file with a key it picks or tries | `wholeFileKeyRefusal`, since the name of a file does not say what it is |
| Uses a saved login, a browse of a cloud drive included | `assertOffSharedLogins`. Sharing a destination asks `assertSharedLoginsAlone`. |
| Writes restored files | `writeTargetRefusal` for the target, `callerReachesHost` for Docker volumes of the server, `restoredFileRefusal` for names like a backup or a sidecar |
| Writes a restored SQLite or Firebird file | `planFileTargets` before the start and `readyFileTarget` before the write, over the rules of `resolveFileTarget` |
| Saves or lists the folder of a directory source | `assertSourceFolder`, a restore folder `assertRestoreFolder` |
| Uses a local path (Local Filesystem, SQLite, the shared folder of SQL Server) | `assertOffOwnData` or `resolveAdapterConfig` |
| Lists every destination in a task | `scanRefusal` |
| Names a job | `assertJobFolderName`. No job is called like `config-backups`. |

- A form that logs in with the secrets of the connection it edits fills them in through `mergeStoredSecrets`, which does so only while the address is the stored one, never through `mergeSecrets`. The checks of a saved login on a form get the config that is dialed, so a route that dials another mode sets it before the check. A lint guard checks that.
- A restore of files counts as one to the origin only while a run recorded that file with its digest (`originOfBackup`), never by what the archive or the request says of itself.
- Every SSH client goes through `sshHostVerifier` (`src/lib/transport/host-key.ts`), or `rsync-host-key.ts` for OpenSSH, never a `hostVerifier` or `StrictHostKeyChecking` of its own. A request never sets a pin through its metadata, and a copy of a connection starts without one. A form helper that logs in with stored secrets marks the config with `markFormHostKey`.
- Whatever writes `AdapterConfig.metadata` after slow work uses `mergeAdapterMetadata` or `writePinMetadata`. Writing back a copy read before drops a pin taken meanwhile.
- The settings of the platform point only at connections and keys of the home tenant, in `runAsTenant(HOME_TENANT_ID)`. A customer's destination must never receive the configuration backup, which holds every key.

### better-auth endpoints

The browser calls some better-auth endpoints itself, so page checks are not enough. `beforeAuth` in `src/lib/auth/index.ts` refuses them through `profile-guard.ts`. A new endpoint that changes the profile goes into `PROFILE_ENDPOINTS`, or into `SERVER_ONLY_ENDPOINTS` when an action of DBackup wraps it, and gets its audit entry in `security-audit.ts`. `main-address-guard.ts` refuses a provider or a passkey at another address than `BETTER_AUTH_URL`, and names that address only to one of `TRUSTED_ORIGINS`. DBackup trusts no device, so a truthy `trustDevice` is refused. `sign-up-guard.ts` refuses a sign-up from the browser once an account exists.

## Audit log

Every action and route that changes something, runs something, restores or hands out data writes an entry once it succeeded: `auditService.log(user.id, ...)` in an action, `auditService.logFor(ctx, ...)` in a route. See [audit.md](../docs/developer-guide/advanced/audit.md).

- `details.name` names the record (a backup: `file`, `destination`), read before a delete. An update keeps `changes` from `diffFields`, a secret as a field with `secret: true`, never its value.
- A read that reaches a server or storage with a login (folders, volumes, tables) writes one through `auditedProbe` or `logProbe`, never with the config.
- An entry about a record goes into the log of its tenant, also from All tenants. A change of the platform goes into the log of the home tenant: `PLATFORM_LOG` in an action, `platformLogFor(ctx)` in a route.
- A new reader of the log goes through `originShown`, which hides addresses of outsiders from a customer's tenant.
- Sign-ins, sign-outs and changes through better-auth are written by hooks (`sign-in-audit.ts`, `security-audit.ts`, `sso-link-audit.ts`), never by the browser.
- Display preferences of the own account, like colors and table layouts, write no entry. Such an action says so in its comment.

## Validation

- Zod on every boundary, `z.coerce` for anything from a form or query string. Adapter schemas live in `src/lib/adapters/definitions/`.
- A connection config is checked with `assertConfigFitsSchema` before it is stored. A config of a form that nothing stores goes through `assertConfigOffHost` or `overlayCredentialsOnConfig`, never to an adapter as sent.
- A body that names other records by id is parsed with a schema whose ids are strings, like `parseJobBody`. Prisma takes an object like `{ set: "<id>" }` on a foreign key as a write of its own. `assertOwnRecords` is the second line.
- `pnpm api:reference` writes the API reference `api-docs/openapi.yaml` from the routes and their texts in `src/server/reference`, never edit the file. A new public route gets its text and the schema of its answers there, one of the app alone a line in `tests/unit/server/api-reference.test.ts`. A handler that reads its body itself with `readBody` names the schema in `readsBody`. See [server.md](../docs/developer-guide/core/server.md#the-api-reference).

## Database access

- Prisma Client for everything. Raw SQL needs a measured reason and a comment. Prisma is only for DBackup's own SQLite store, the databases it backs up are reached through adapters.
- Prisma 6 on SQLite fails on a `findMany` of more than 999 parents that orders a relation. `relationOrderPaging` handles it for the client in `src/lib/prisma.ts`, a client of its own like `openCopy` does not have it.
- SQLite refuses an `OR` with thousands of entries, so never build one per job, see `newest-runs.ts`.
- Schema changes follow the migration workflow in the root [CLAUDE.md](../CLAUDE.md).

## State in memory

`pnpm dev` loads a module anew after a change, while the runs that still go on keep the copy they started with. So a Map or a `let` at the top of a module is one per copy.

- State that more than one request or run shares goes through `processState` from `src/lib/core/process-state.ts`. A lint guard finds what does not, and its list names what may stay per copy and why.
- An error class that is caught after a shared promise carries a `kind`, like those in `src/lib/logging/errors.ts`, so `instanceof` holds across the copies.
- The whole server shares one Prisma client with one connection. A statement that takes long, like a VACUUM, runs in `withOwnConnection` of `src/lib/prisma.ts`, or every page waits behind it.

## Responses, errors and logging

- Actions and routes answer `{ success: boolean, message?: string, data?: any, error?: string }`. Client code and test mocks rely on it.
- `const log = logger.child({ service: "MyService" })`, then `log.error("Operation failed", { jobId }, wrapError(error))`. Never `console.*`. Log specific fields, never a session, user or config object, since configs carry decrypted secrets.
- A service throws `ValidationError`, `ConflictError`, `NotFoundError`, `PermissionError` or `ServiceError` for a sentence the user should read, never a plain `Error`.
- An action answers an error through `userMessage`, a route lets `apiRoute` answer: a refusal with its sentence, anything else with `failure` and status 500. Never send `error.message` or `getErrorMessage(error)`. Two lint guards check it. `runBulk` answers each failed row the same way.
- Store dates in UTC and handle them with `date-fns` and `date-fns-tz`. Never rely on the local time of the server.

## Runs

The pipeline in `src/lib/runner/steps/` is described in [runner.md](../docs/developer-guide/core/runner.md), the archive in [archive-format.md](../docs/developer-guide/reference/archive-format.md).

- Add a step as a new file, not by growing an existing one. Context flows through `RunnerContext`.
- `Partial` means some destinations succeeded and others failed. A skipped air-gapped destination keeps the run a `Success`, so whatever counts copies, offline connections or alerts leaves it out through `isAirGapped` or `isNotConnected`.
- A job never runs twice at once, a pending run waits for the running one. Every run keeps its files in `ctx.runDir`.
- Older backup formats are still restored but never written.

## Encryption

- Secrets at rest use `encrypt` and `decrypt` from `src/lib/crypto` with `ENCRYPTION_KEY`, backup files the user's encryption profiles. See [encryption.md](../docs/developer-guide/advanced/encryption.md).
- `.meta.json` of an encrypted archive carries the database names in clear.
- The Prisma client decrypts `clientId`, `clientSecret` and `oidcConfig` on every read of `ssoProvider`. A read whose result leaves the server selects its fields like `PROVIDER_SELECT`, never `clientSecret` or `oidcConfig`.

## System tasks and health checks

Tasks and their default schedules are in `src/services/system/system-task-definitions.ts`. They run as system, without permission checks.

- A task that follows a setting reads and writes that setting as its switch, never a second one.
- A schedule is checked with `isValidCron` before it is stored. A task set to run at start runs in `scheduler.init()`, never from `refresh()`, which runs after every saved job.
- Run now goes through `startSystemTask`. A run function returns a `TaskOutcome`.
- Work that needs the database alone, like the VACUUM of `OPTIMIZE_DATABASE`, holds new runs back with `beginRunHold()`.
- Health checks tick every minute but check only what is due, spread over the minute. Every check over SSH is a login that opens a PAM session, so a new task that logs in keeps its logins rare too. See [healthcheck.md](../docs/developer-guide/advanced/healthcheck.md).

## Notifications

- Events are defined in `src/lib/notifications/types.ts` and `events.ts`. The per-job events (`BACKUP_SUCCESS`, `BACKUP_PARTIAL`, `BACKUP_FAILURE`) are deliberately not in `EVENT_DEFINITIONS`, since each job configures them.
- Every mail is `renderNotificationEmail()`, with tables and inline styles. Mail clients draw no SVG, so its icons are PNGs from `pnpm email:icons`.

## Configuration backup

It copies the whole database, `ENCRYPTION_KEY` included, and shares destinations with the backups of jobs. See [config-backup.md](../docs/developer-guide/advanced/config-backup.md).

- Whatever counts or deletes backups of a job leaves its files alone, by `isConfigBackupPath` or a `.meta.json` with `sourceType: "SYSTEM"`.
- The re-encryption of a restore searches the copy for encrypted values, so a new table needs no code there.
- A foreign key error while importing an older JSON file is a bug.

## Recently deleted

Deleting an encryption key, credential profile, connection, job or user keeps a snapshot in `DeletedRecord` (`src/services/trash/`), in the transaction of the delete, unless `permanently`.

- A new table that cascades from one of the five belongs in `trash-snapshot.ts`, or a restore loses it.
- Restoring, purging and deleting `permanently` need `TRASH_ADMIN_PERMISSION` beside the right of the kind. Undo of the viewer's own delete within 5 minutes needs only the latter.
- The snapshot of an account waits where `accountTrashPlace` says, never in the tenant that deleted it. The groups in it cap who restores or purges it, like the live account (`groupBeyondRefusals`).

## SSO

A new provider goes into `src/lib/adapters/oidc/`, implements `OIDCAdapter`, calls `validateOutboundUrl` before it fetches, registers in `OIDC_ADAPTERS` and gets a logo in `src/components/oidc/provider-logos.ts`. What the browser sends to better-auth, like `requestSignUp`, is checked against the saved provider in `sso-guard.ts`. See [sso.md](../docs/developer-guide/advanced/sso.md).
