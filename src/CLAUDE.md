# Backend and Application Logic

Rules for `src/app/actions/`, `src/app/api/`, `src/services/`, and `src/lib/`.

> **Editing any `.tsx` file - including pages and client components under `src/app/` - means reading [components/CLAUDE.md](components/CLAUDE.md) first.** That guide owns the design system (ScrollArea, dialogs, forms, tables, dark mode) and applies project-wide, not only to `src/components/`.

Adapter rules live in [lib/adapters/CLAUDE.md](lib/adapters/CLAUDE.md).

## Layer boundaries

| Layer | Path | Allowed to contain |
| :--- | :--- | :--- |
| Routes | `src/app/**/page.tsx` | Data fetching via services, prop passing. No business logic. |
| Server Actions | `src/app/actions/**` | Auth check, Zod validation, one service call, revalidate. Nothing else. |
| API routes | `src/app/api/**` | Auth context, permission check, service call, response shaping. |
| Services | `src/services/**` | All business logic. The only layer that owns rules. |
| Adapters | `src/lib/adapters/**` | Protocol-specific I/O behind a shared interface. |

Services must not perform permission checks - that is the caller's job. Services must not import from `src/app/`.

### Service domains

```
src/services/
  jobs/          job-service.ts, job-list-service.ts and job-overview.ts (the rows of the Jobs page), job-page-service.ts (one page of the Jobs page with its counts, the page reads only that), schedule-load-service.ts (the schedule picker), job-timeline-service.ts (the Timeline and Upcoming views, with the queue played through by `planQueue` in `lib/core/queue-plan.ts`), queue-snapshot.ts and queue-schedules.ts (the scheduled jobs of every tenant with their usual length and their planned runs, cached once for all, read by other-tenant-queue.ts)
  backup/        backup-service.ts (runJob), retention-service.ts (GFS), encryption-service.ts, integrity-service.ts
  restore/       restore-service.ts, preflight.ts, pipeline.ts, smart-recovery.ts, types.ts, shared-restore-log.ts (scrubs the run of a customer's restore of a shared database down to that database), run-logs.ts (that run and the provider's run beside it with the whole log), restore-record.ts (what the restore read and every database and folder it restored, kept in the metadata of its run)
  auth/          auth-service.ts, api-key-service.ts, credential-service.ts, api-keys-model.ts (API keys tab page model), api-key-details.ts (the panel of a key), login-page-service.ts (what the public login page shows, never a secret of a provider), password-policy-service.ts (the rules of Settings > Passwords)
  sso/           oidc-provider-service.ts, oidc-registry.ts, oidc-discovery.ts (the endpoints of a provider), sso-providers-model.ts (SSO tab page model), sso-connections-service.ts (the providers linked to the own account), email-domain-claims.ts (an email whose domain the provider of another tenant claims)
  storage/       storage-service.ts, verification-service.ts, storage-alert-service.ts, storage-lookup.ts, backup-contents.ts (analyze and browse an archive), restore-path-check.ts
  databases/     database-list-service.ts (cached database lists), database-explorer-service.ts (Database Explorer page model), database-page-service.ts with database-list-model.ts and database-facts.ts (the Databases tab a page at a time)
  history/       run-list-service.ts (the runs of the History page), newest-runs.ts (the newest run of each job in one query, never an `OR` per job, which SQLite refuses at a few thousand jobs), run-detail-service.ts (the page of a run), run-steps.ts, run-summary.ts, run-dumps.ts, restore-summary.ts with restore-rows.ts (the summary of a restore run, from its record), run-checks.ts, run-problems.ts, known-problems.ts
  vault/         vault-keys.ts and vault-credentials.ts (the tabs of the Vault page), vault-audit.ts (what the audit log knows), key-id.ts, vault-counts.ts
  notifications/ notification-log-service.ts, system-notification-service.ts, notification-settings-service.ts (the Notifications part: events, default channels, Send a test), notification-test-data.ts
  system/        healthcheck-service.ts, system-task-service.ts (with -definitions, -runs, -settings), update-service.ts, db-version-service.ts, certificate-service.ts, settings-model.ts (Settings page model), system-settings-service.ts (General, Sign-in, Privacy), rate-limit-settings-service.ts, data-retention-service.ts, database-service.ts, database-optimize.ts (the system task Optimize the database), login-image-service.ts (the picture of the login page, checked by its bytes)
  config/        database-copy.ts (the copy the backup uploads), copy-inspect.ts, copy-rekey.ts, open-backup.ts, pending-restores.ts, restore-staging.ts and restore-flow.ts (its restore), import.ts with import-context.ts and one import-*.ts per part (JSON files of older versions), config-service.ts, parse.ts, restore-pipeline.ts, config-backup-settings.ts (the Configuration backup part)
  templates/     naming-template-service.ts, notification-template-service.ts, retention-policy-service.ts, schedule-preset-service.ts, exclude-pattern-preset-service.ts, templates-model.ts (Templates page model), retention-targets.ts and retention-preview.ts (what a retention change removes)
  user/          user-service.ts, users-model.ts (Users tab page model), user-details.ts (the panel of a user), group-service.ts, groups-model.ts (Groups tab page model), tenant-group-templates.ts (groups the platform makes once for tenants, a linked group in each), group-details.ts (the history of a group), account-visibility.ts (who may see which account and its picture), preference-service.ts (table layouts, views and the colors of the tasks), profile-model.ts (Profile page model), avatar-service.ts (the pictures of the people, in the database) with avatar-import.ts (moves the files of earlier versions in once at the start)
  trash/         Recently deleted: trash-snapshot.ts (keepInTrash, the snapshot a delete keeps), trash-restore.ts, trash-service.ts (list, restore, purge, cleanup)
  dashboard/     overview-service.ts (page model), aggregates.ts (cached history), health.ts, trends.ts, cache.ts
  audit/         the Audit log tab: audit-list-service.ts (page, filters, numbers), audit-details.ts, audit-timeline.ts, audit-export.ts (CSV)
  search/        search-service.ts (what the search in the header finds by name, only of the kinds its caller allows) with search-admin.ts (people, templates, Vault), search-types.ts (shared with the browser)
  tenant/        tenant-service.ts (create, rename, delete, switch, `setSharing`), tenant-seed.ts (the built-in templates of a new tenant), membership-service.ts (the group of a user in a tenant, platform admins), invitation-service.ts (links that add someone to a tenant), database-assignments.ts (the databases of a shared server given to customers), shared-servers.ts (a shared server that outlives its connection, `sharesWithCustomers` and `assertCustomer`), database-moves.ts (a database moved to another server), shared-databases.ts with shared-places.ts and shared-backups.ts (what a customer sees of them, the one path that reads across tenants on purpose) and shared-on-demand.ts (a backup a customer starts) with shared-backup-runs.ts (the customer's short run of it, a follower of the real run, see `src/lib/execution/follower-runs.ts`), tenant-network.ts (whether a tenant reaches the local network, `Tenant.blocksLocalNetwork` with `allowedNetworks`, checked for every host a connection dials, see `src/lib/network/` and `src/lib/adapters/dialed-hosts.ts`). Which tenants give databases away is `Tenant.sharesWithCustomers`, a customer's own servers never do. Who may share is `SHARE_PERMISSION` in `src/lib/tenant/sharing.ts`, who may see it `SEE_SHARING_PERMISSION`, and who held a database at a time `holderAt` in `src/lib/tenant/database-owner.ts`
  audit-service.ts, dashboard-service.ts   (flat, no subdirectory)
```

## Security: RBAC is mandatory

Two guard patterns exist. Use the one matching the entry point.

**Server Actions** - `checkPermission` must be the first meaningful line:

```typescript
"use server";

export async function updateJob(id: string, input: UpdateJobInput) {
  await checkPermission(PERMISSIONS.JOBS.WRITE); // 1. Auth
  const data = UpdateJobSchema.parse(input);      // 2. Zod validation
  const job = await jobService.update(id, data);  // 3. Service call
  revalidatePath("/jobs");                        // 4. Revalidate
  return { success: true, data: job };
}
```

**API routes** - `getAuthContext` supports both session cookies and API key Bearer tokens:

```typescript
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(await headers());
  if (!ctx) return unauthorized(); // 401 with the reason of a disabled or expired key, @/lib/server/unauthorized
  await checkPermissionWithContext(ctx, PERMISSIONS.SOURCES.READ);
  // ...
}
```

Both helpers come from `@/lib/auth/access-control`. Constants live in `@/lib/auth/permissions`.

Rules:
- The guard runs **before** any data is fetched. Loading first and checking after is an information leak.
- Match the permission to the operation: mutations use `.WRITE` / `.DELETE`, reads use `.READ`.
- Self-service actions where any authenticated user may act on their own data are exempt, and must be annotated `/** @no-permission-required */` with a justification.
- Intentionally public routes (health check, auth callbacks, OAuth redirects) need an explicit comment saying why.
- A route that starts what only a signed-in person finishes, like the OAuth consent of a cloud drive (`adapters/*/auth`, `oauthStartRefusal` in `src/lib/server/oauth-callback.ts`), answers an API key with 403.

Permission categories: `USERS`, `GROUPS`, `SOURCES`, `DESTINATIONS`, `JOBS`, `STORAGE`, `HISTORY`, `DASHBOARD`, `AUDIT`, `NOTIFICATIONS`, `VAULT`, `CREDENTIALS`, `PROFILE`, `SETTINGS`, `TENANT_SETTINGS`, `API_KEYS`, `TEMPLATES`, and `PLATFORM`, which only a platform group gives. Storage has extra verbs (`DOWNLOAD`, `RESTORE`, `DELETE`), jobs have `EXECUTE`.

### Platform admins and accounts

The platform has rights of its own, `PERMISSIONS.PLATFORM.*` (tenants, accounts with the platform groups, the sign-in providers to see, the shared databases), which only a platform group gives and a platform admin holds. The tenants and their members check `platform-tenants:*` (`actions/tenant/tenant.ts`, `members.ts`), the accounts of every tenant and the platform groups `platform-accounts:*` (`actions/auth/platform-group.ts`), sharing databases `SHARE_PERMISSION` in `src/lib/tenant/sharing.ts`, on the servers of a tenant with `Tenant.sharesWithCustomers` only, which `platform-tenants:write` switches. Nobody makes, changes or gives a platform group that may do more than they may, see `src/lib/auth/platform-group-caps.ts`.

No permission is enough for what decides who signs in as whom or brings back every tenant. These refuse anyone who is no platform admin (`User.platformRole`, checked through `viewer.isPlatformAdmin` or `checkPlatformAdmin()`):

- Who is a platform admin, and the account of a platform admin.
- Changing the sign-in providers (`actions/auth/oidc.ts`, `platform-sign-in:write`, which no group gives), since a provider signs in as anyone of its emails.
- The configuration backup itself: its settings, the schedule, switch and Run now of its system task (`platformAdminOnly` in `system-task-definitions.ts`, refused to API keys in `api/settings/system-tasks`), since the file holds every secret of the instance. What it goes through as well: changing or deleting its destination, revealing or changing the saved logins of that destination or signing in with them on another connection or in a connection form (`savedLoginRefusal`, also for a connection that already holds one and gets a new config), writing restored files into it, also to the origin of a directory source (`checkTargets` of the file restore) and through the directory mappings of a full restore (`assertRestoreTargetsAllowed`, which `RestoreService.restore` runs with the caller it is given), and revealing, deleting or putting into a recovery kit its key ask `configBackupTargetRefusal` in `src/lib/server/config-backup-target-guard.ts`, which also refuses API keys. A new route or action that changes a connection, a login or a key, or reveals one, asks it too.
- The configuration restore (`actions/backup/config-management.ts` and the routes under `api/settings/config-backup/restore`, which also refuse API keys) and the database download. A configuration backup at a destination holds the same keys, so every route that downloads, opens or restores a backup by its path asks `configBackupRefusal` in `src/lib/server/config-backup-guard.ts` first, and a link never serves one (`configBackupLinkRefusal`). The routes under `api/setup/restore` answer only while no account exists, and `src/lib/auth/sign-up-guard.ts` refuses a sign-up from the browser once one does, so New user signs up from the server.

An account belongs to every tenant it works in. A change of the account itself (password, second factor, sessions, name, email, delete) goes through `accountRefusal` in `src/lib/auth/account-access.ts`, read by `userService.accountRefusalFor`: only a platform admin changes the account of a platform admin, an account of a platform group only someone with `platform-accounts:write` who may give that platform group (`platform-group-caps.ts`), any other account whoever holds `platform-accounts:write`, and the admin of a tenant only an account that works in that tenant alone. `platform-accounts:*` reach only the tenants of the platform group (`PlatformReach`, `AccountActor.reach` from `userService.accountsReachOf`): a group of some tenants sees the accounts with a membership in one of them (`accountsSeenReach` in `services/user/account-visibility.ts`) and changes one only while it reaches every tenant of it, an account of no tenant counting as one of the home tenant, or of the tenant whose sign-in provider claims its email when no platform role or group holds it (`userService.accountOf`, `placelessTenantOf`, read by the lists through `foreignClaimsOf`). On top of all that nobody but a platform admin changes an account whose group in one of its tenants may do more than they may there (`heldGroupBeyond`, from `AccountTarget.groups` and `AccountActor.permissionsByTenant`), since whoever sets its password signs in as it, and the lists of users mark such a row `groupBeyond` (`services/user/account-groups-beyond.ts`) for `accountLock`. A new place that lists or changes accounts by these rights goes through them, and a new place that ends a membership asks `membershipEndRefusal` (`services/tenant/membership-end.ts`), a group for tenants that leaves a tenant without a group for its members included, and keeps someone who manages the members of the tenant (`assertManagersStay`), since taking an account out of a tenant can leave it working alone where the caller manages the users. The own name, email and second factor follow the `profile:*` permissions, also for someone who may manage users. An email of a domain that the sign-in provider of another tenant claims goes to an account only from a platform admin or someone whose reach covers that tenant (`emailClaimScope`), see `src/services/sso/email-domain-claims.ts`. Wherever an email is set (New user, Edit, the own profile, a restore from Recently deleted under a new email), an email that has an account goes through `takenEmailRefusal` in `services/user/new-account-email.ts`, which names the account only to whoever may see it and counts the other answers, and a unique error of the database answers its fixed sentence, never its own words.

A group is given and taken through `roleRefusal`: nobody hands out or takes away a group that may do more than they may, on Platform > Tenants against what they may in that tenant (`actorIn` in `services/tenant/member-admin.ts`), where someone of a platform group also looks after only the tenants their platform group reaches. `updateUserGroup` and `moveUsersToGroup` give a group of the tenant only to its people (`membershipService.isPersonOf`) and never to a platform admin, unless a platform admin gives it. An account of no tenant joins another tenant than its place (`placelessTenantOf`) only past `placementRefusal` in `services/tenant/member-rules.ts`, which every path that gives someone else a membership asks. Nobody changes or deletes a group they hold in any tenant, and an API key never gets more than `ownerPermissionsIn` allows its owner in the tenant of the key, which leaves out every right of the platform but `platform-sharing:*` in a tenant that shares databases and that the owner's platform group reaches (`platformRightsIn`, the same for a session) and `platform-tenants:*` with `platform-accounts:*` in the home tenant, bounded by the reach of the owner. A key acts as its owner, with the owner's groups and reach, so only its owner and a platform admin rotate it, enable it again, change its permissions or let it run longer (`holdsKey` in `src/lib/auth/api-key-change-rule.ts`, read by `actions/auth/api-key.ts` and by `mayChangeKey` and `keyHandlers` in the API keys tab). Anyone else with `api-keys:write` only takes access away: they disable, delete or rename it or let it run out sooner, and the key dialog offers nothing else on it. A new way to change a key follows this rule, never a comparison of rights or reach. The routes under `/api/tenants` and the actions of Platform > Tenants share their rules in `services/tenant/tenant-admin.ts`, `member-admin.ts` and `invitation-admin.ts`, see the developer guide of tenants. A new action of this kind follows the same pattern and gets a guard test.

A connection that reaches the server DBackup runs on (`hostLocalReason` in `src/lib/adapters/host-local.ts`: Local Filesystem, SQLite in local mode, Docker Volumes without SSH, a database in direct mode with extra options, a socket or a MongoDB URI, SQL Server with a shared folder, unsafe rsync options, SSH through the keys or agent of the server) is added, changed, copied, tested, browsed and restored from Recently deleted by a platform admin with a session in the home tenant alone, `mayReachHost()` in `config-resolver.ts`. `assertMayReachHost` and `assertMayManageHostLocal` in `services/adapters/adapter-create.ts` and `assertConfigOffHost` ask it, the browser of a local path asks `checkPlatformAdmin()`, and the connection form opens such a connection read-only for anyone else from `hostLocal` of the DTO. A run never asks, the members of the home tenant pick such a connection in their jobs, so `own-data.ts` stays a second line for everyone at run time. A new path that changes or tries a connection asks one of them. Three more places hold the line a run cannot: an SSH key profile with `authType: "agent"` is created or changed only when `mayReachHost()` (`loginHostReason`, `credential-service.ts`), since a profile changes every connection that uses it without their save. The folders and volumes of a saved connection of this kind (`adapters/[id]/browse`, `adapters/[id]/volumes`) need `jobs:write` or `storage:restore` beside `destinations:read` (`HOST_FOLDER_PICKERS` in `location-browse-service.ts`), so the platform-admin rule above means the browse of a form, while the members who pick folders of an existing one in a job or a restore keep listing them. A restore into Docker Volumes without SSH is for `callerReachesHost` alone. A restore of files into any other place than the folder or volume the source read needs the right to change the target connection, `destinations:write` in its tenant and `callerReachesHost` for a connection to the server (`writeTargetRefusal` in `services/restore/restore-targets.ts`), and a file named like a backup, its index or its `.meta.json` goes into a storage only from a platform admin with a session (`restoredFileRefusal`).

A storage connection by its id is opened through `findDestination` or `openDestination` in `services/sharing/destination-access.ts`, which take a destination alone and answer `NotFoundError` for a directory source, so the backup routes under `api/storage/[id]` never act on one. Only a lookup that legitimately reads or writes a source passes `{ roles: ANY_STORAGE_ROLE }`, today the target of a restore of files (`findRestoreTarget`, which also leaves out a shared destination with `encryptedOnly`), which the check of its folder (`checkRestorePath`) finds the same way. A path a caller names for a backup goes through `assertBackupPath` in `src/lib/tenant/storage-view.ts` inside the service that deletes or locks it, since the view of a destination nobody shares passes it on as it is, so a new service that writes or deletes a backup by its path asks it too. A route that reads a backup by its path asks `configBackupRefusal` or `configBackupLinkRefusal` (`src/lib/server/config-backup-guard.ts`), which answer such a path with 400 before anything else, and a request schema refines its field with `backupPathIssue` (`src/lib/server/backup-path-schema.ts`), never with an `includes("..")` of its own. The name of a file does not say what it is, so whatever decrypts a whole file with a key it picks or tries asks `wholeFileKeyRefusal` in `src/services/backup/config-key-lock.ts`, which keeps the key of the configuration backup for a platform admin with a session.

The saved login of a destination shared with customers signs in on that destination alone, since its storage holds their folders and only the view of that destination hides them. Whatever saves a connection or lists folders with a saved login asks `assertOffSharedLogins` in `src/services/adapters/shared-login.ts`, the browse routes of the cloud drives included, and sharing a destination asks `assertSharedLoginsAlone`.

Every SSH client pins the host key of its server on the first successful login and refuses another key before anything is sent, unless the connection turned `verifyHostKey` off. The pin lies in `AdapterConfig.metadata.sshHostKeys` and counts only for its host and port (`src/lib/adapters/ssh-host-key-pins.ts`, `src/services/adapters/ssh-host-key-service.ts`). A new SSH client goes through `sshHostVerifier` in `src/lib/transport/host-key.ts`, or through `rsync-host-key.ts` for the OpenSSH client, never with a `hostVerifier` or `StrictHostKeyChecking` of its own. A request never sets a pin through its metadata, a copy of a connection starts without one, and only the accept route trusts a changed key, by the fingerprint the user was shown, read in a handshake that ends before any login (`host-key-probe.ts`). Whatever writes `AdapterConfig.metadata` after slow work goes through `mergeAdapterMetadata` or `writePinMetadata`, a compare-and-set, never through a copy read before, which would drop a pin taken meanwhile. A helper of a form that logs in with the secrets of the connection it edits marks the config with `markFormHostKey`.

A restore of files counts as one to the origin only while a successful run of the job that owns the source recorded that file at that destination, with the SHA-256 of the index the restore reads (`originOfBackup` in `src/services/restore/recorded-origin.ts`), never by what the archive or the request says of itself. A run of a version that recorded no digest counts for a platform admin with a session alone.

The folder of a directory source stays inside the folder of its connection, since SFTP, FTP and SMB join it onto their own. `assertSourceFolder` in `src/lib/archive/remote-paths.ts` refuses a `..` part, also between backslashes or behind `%` escapes, and keeps `/` and an empty folder as the whole connection. `JobService` asks it wherever sources are saved or copied, `01-initialize.ts` again before a run reads, and `location-browse-service.ts` for the path a folder browse lists, so a new path that writes `JobSource.path` or lists folders of a connection asks it too. A folder a restore writes into goes through `assertRestoreFolder` of the same file.

The settings of the platform point only at connections and keys of the home tenant, like the destination and key of the configuration backup and the channels of Settings > Notifications. Their lists, their checks on save and the runs that use them read in `runAsTenant(HOME_TENANT_ID)` or filter on it, whichever tenant the admin works in. A customer's destination must never receive the configuration backup, which holds the key of every login.

### The own profile

The `profile:*` permissions decide what someone changes of their own account, on the server as well as on the page. The actions in `actions/auth/profile.ts` check the permission of each field that changes, `updateOwnPassword`, `togglePasskeyTwoFactor` and the SSO link actions check theirs, and `src/lib/auth/profile-guard.ts` refuses the better-auth endpoints the browser calls itself, like `/two-factor/enable` or `/passkey/delete-passkey`, from `beforeAuth` in `src/lib/auth/index.ts`. A new better-auth endpoint that changes the profile goes into `PROFILE_ENDPOINTS`, or into `SERVER_ONLY_ENDPOINTS` when an action of DBackup wraps it with its checks and audit entry, like `/update-user` and `/unlink-account`, which the browser may then not call itself. DBackup trusts no device, so `beforeAuth` refuses a truthy `trustDevice` on `/two-factor/verify-*` (`asksTrustedDevice`), since a trusted device skips the second factor and its sign-in entry.

## Password rules

Every new password follows the rules of Settings > Passwords, in `src/lib/auth/password-policy.ts` for the server and the browser alike. `authService.createUser` and `authService.setPassword` check them through `assertPasswordAllowed`, and `password-guard.ts` checks the better-auth endpoints the browser calls itself, like sign-up and change-password. A new way to set a password goes through one of them, and its field shows `PasswordChecklist` from `components/auth/` under it, with Generate from the same module.

## Global search

`GET /api/search` searches each kind only while the viewer may open the page that lists it, from the flags of `SearchScope` the route sets. A new kind gets a flag, a finder in `src/services/search/` that selects no secret, and rows with `needs` in `src/components/layout/search-items.ts`, which also hide a recent entry once its permission is gone.

## Audit log

Every Server Action and API route that changes something, runs something, restores or hands out data writes an entry once it succeeded: `auditService.log(user.id, ...)` in an action, `auditService.logFor(ctx, ...)` in a route, which records the API key of the request. The service reads the address and browser of the request and keeps the name of the user, so callers never pass them.

- Every entry names its record in `details.name` (a backup: `file`, `destination`), read before a delete.
- A read that reaches a server or a storage with a saved login or one of a form, like listing folders or volumes, checking a folder of a restore target or a token of a cloud drive, writes an entry once it ran through `auditedProbe` or `logProbe` in `src/services/adapters/probe-audit.ts`, with a `ProbeAction` of its own and never the config. An entry about a record of a tenant goes into the log of that tenant, also from All tenants, through the `place` argument of `logFor`, like the reads of the Database Explorer with `connectionPlace`.
- An update keeps `changes` from `diffFields` in `src/lib/core/audit-diff.ts`, before and after as a person reads them. A secret is a field with `secret: true`, never a value.
- Sign-ins, failed sign-ins and sign-outs are written by the better-auth hooks in `src/lib/auth/sign-in-audit.ts`, never by the browser, and so are the changes of the own second factor, passkeys and sessions the browser makes through better-auth, in `src/lib/auth/security-audit.ts`. A provider linked to the account that is signed in is written by the link hook, `recordSsoLink` in `src/lib/auth/sso-link-audit.ts`. A new better-auth endpoint the browser calls that changes the account gets its entry there.
- A change of the platform, like a setting of the instance, a system task or the configuration restore, goes into the log of the home tenant whichever tenant the admin works in: `PLATFORM_LOG` from `src/services/system/settings-save.ts` as the origin in an action, `platformLogFor(ctx)` in a route.
- `originShown` in `src/services/audit/audit-rows.ts` hides the address and browser of someone who is no member of a customer's tenant from its log, so a new reader of the log goes through it.
- The display preferences of the own account, the task colors (`saveTaskColorsAction`) and the layouts and defaults of the tables and views (`saveTableLayout`, `saveViewLayout`, `saveTableDefaults`), write no entry. They change only how the page looks to whoever saves them, nothing of the data, the rights or the sign-in. A new action of that kind says so in its comment, anything else gets an entry.

The sentence the Audit log tab shows comes from `describeEntry` in `src/lib/core/audit-sentence.ts`, which lists the details keys it reads. See `docs/developer-guide/advanced/audit.md`.

## Validation

Zod on every boundary. Adapter config schemas live in `src/lib/adapters/definitions/`, split into `database.ts`, `storage.ts`, `notification.ts`, and `shared.ts` for common field helpers.

```typescript
export const MySQLSchema = z.object({
  host: z.string().default("localhost"),
  port: z.coerce.number().default(3306),
});
```

Use `z.coerce` for anything arriving from a form or query string.

A connection config is checked against the schema of its adapter before it is stored (`assertConfigFitsSchema` in `src/lib/adapters/config-check.ts`), and a value that reaches a string a program parses is checked again in the adapter, see the Security part of [lib/adapters/CLAUDE.md](lib/adapters/CLAUDE.md). A config of a form that nothing stores, like a test, a browse or a list of tables, has the types of its fields checked by `assertFormConfigTypes`, which `assertConfigOffHost` runs first, since the guards of hosts and local paths read a field only while it is text. A new form route goes through `assertConfigOffHost` or `overlayCredentialsOnConfig`, never to an adapter with the body as sent.

A request body that names other records by their id is parsed with a schema whose ids are strings, like `parseJobBody` in `src/lib/core/job-body.ts`, before a service reads it. Prisma takes an object like `{ set: "<id>" }` on a foreign key as a write of its own, so a body passed on unchecked links a record no check ever read. `assertOwnRecords` throws for a value that is no id, as the second line.

## Response format

```typescript
{ success: boolean, message?: string, data?: any, error?: string }
```

Client code relies on this shape, including mocked responses in tests.

## Database access

- Prisma Client for everything. No raw SQL unless there is a measured performance reason, and then leave a comment saying why.
- Prisma 6 on SQLite panics on a `findMany` of more than 999 parents that orders one of their relations under a `select` ("no entry found for key"), and refuses one whose relation filter negates over as many. `relationOrderPaging` in `src/lib/prisma-paging.ts`, added to the client in `src/lib/prisma.ts`, reads such a query in pages of 999. A client of its own, like the copy of `openCopy`, does not have it.
- Schema changes go through a migration file. See the migration workflow in the root [CLAUDE.md](../CLAUDE.md).
- The target databases DBackup backs up are reached through adapters, never through Prisma. Prisma is only for DBackup's own SQLite store.

## Logging and errors

```typescript
import { logger } from "@/lib/logging/logger";
import { AdapterError, wrapError, getErrorMessage } from "@/lib/logging/errors";

const log = logger.child({ service: "MyService" });

log.info("Operation started", { jobId });
log.error("Operation failed", { jobId }, wrapError(error));
```

- Never `console.*`, including inside `.catch()` handlers.
- Log specific fields, never whole session, user, or config objects - configs carry decrypted secrets.
- Error classes: `DBackupError` (base), `AdapterError`, `ConnectionError`, `ConfigurationError`, `ServiceError`, `NotFoundError`, `ValidationError`, `PermissionError`, `AuthenticationError`, `BackupError`, `RestoreError`, `EncryptionError`, `QueueError`.
- Wrap unknown catches with `wrapError(e)` before logging or rethrowing.
- Errors returned to the client are sanitized. Internal detail goes to the log, not the response. A route answers a refusal written for the user (`ValidationError`, `NotFoundError`, `ConflictError`, `PermissionError`) through `serviceRefusal` or `requestRefusal` in `src/lib/server/permission-refusal.ts`, and any other failure with a fixed sentence and status 500, never `error.message`. `tests/unit/lint-guards/route-error-detail.test.ts` checks it and lists the few routes that pass the answer of a server the caller points them at. A Server Action answers an error through `userMessage`, never `getErrorMessage(error)`, and reads `.message` only on a line that checks one of those classes with `instanceof`, which `tests/unit/lint-guards/action-error-detail.test.ts` checks. `userMessage` in `src/lib/logging/user-message.ts` passes the message of an error written for the user (`ValidationError`, `ConflictError`, `NotFoundError`, `PermissionError`, `ServiceError`) and answers a fixed sentence for anything else, which it logs. A service throws one of those classes for a sentence the user should read, never a plain `Error`. `runBulk` in `src/lib/core/bulk.ts` answers each failed row the same way, so a function it runs throws one of them for a sentence the row should show.

## Dates

Store UTC (ISO 8601). Manipulate with `date-fns` / `date-fns-tz`. Never rely on local system time on the server. Backend formatting helpers in `src/lib/utils.ts`: `formatBytes`, `formatDuration`, `compareVersions`. Display formatting is a UI concern - see [components/CLAUDE.md](components/CLAUDE.md).

## Backup pipeline (`src/lib/runner`)

```
01-initialize.ts  Fetch job, resolve adapters
02-dump.ts        Dump every source to temp files and pack them into the archive of the run (combined-dump.ts)
03-upload.ts      Upload the .tar with its .index and .meta.json to every destination (sets Partial on partial failure)
04-completion.ts  Cleanup temp files, finalize, fire notifications
05-retention.ts   Apply retention policy
```

Every job writes one `.tar` per run, one database or many, with or without directory sources. The archive writer in `src/lib/archive/` compresses and encrypts each entry on its own, so the archive stays seekable. The layout is in `docs/developer-guide/reference/archive-format.md`. Older formats (a bare dump, a TAR with a version 1 manifest) are still restored but never written.

Context flows through `RunnerContext` in `src/lib/runner/types.ts`. Add a step by adding a file here, not by growing an existing one.

**Execution statuses**: `Pending`, `Running`, `Success`, `Partial`, `Failed`, `Cancelled`. `Partial` is set in `03-upload.ts` when some destinations succeed and others fail.

**Air-gapped destinations** (`src/lib/core/air-gap.ts`, `airGapped` in the metadata of the connection) are connected only now and then. The upload asks one right before it with `isConnected` from `steps/air-gap.ts` and skips it when it does not answer, which keeps the run a `Success`. Anything that counts copies, connections that do not answer or offline alerts leaves one out through `isAirGapped` or `isNotConnected`, so a new place that does goes through them too.

## Queue system (`src/lib/execution/queue-manager.ts`)

FIFO queue with configurable concurrency:

```
runJob(jobId) -> Execution (Pending) -> processQueue()
                                            |
                    reads SystemSetting "maxConcurrentJobs" (default 1)
                                            |
                    starts next pending job if a slot is free
```

`processQueue()` runs after every enqueue and every completion. Jobs execute via `performExecution()` in `src/lib/runner.ts`. A pending run waits while another run of the same job is Running, so a job never runs twice at once. Every run keeps its archive and sidecars in its own directory (`ctx.runDir`), which `stepCleanup` removes.

## Encryption (two layers)

**System encryption** (`ENCRYPTION_KEY` env var) protects secrets at rest - DB passwords, SSO secrets, credential profiles:

```typescript
encrypt(plaintext) / decrypt(ciphertext)   // AES-256-GCM, src/lib/crypto/index.ts
decryptConfig(obj)                          // recursively decrypts config objects
```

A saved connection reaches the browser with its secrets removed, so its edit form sends them back blank. Every place that fills them in from the stored config (`applyStoredSecrets` for a test, a browse or a list of databases, `updateAdapter` for a save) goes through `mergeStoredSecrets` in `src/lib/adapters/stored-secrets.ts`, which fills them only while the submitted config dials the same hosts, ports and SSH host as the stored one, see `dialed-hosts.ts`. At a new address it leaves a secret of a saved login's slot behind while a saved login is assigned to that slot and answers a `ValidationError` otherwise, so it needs the logins of the request. Never call `mergeSecrets` on a submitted config yourself.

The checks of a saved login on a form (`assertMayApplySavedLogin`, `assertOffSharedLoginsOfForm`) compare the address of the config they get, so they get the config that is dialed. A route that dials another mode than the form names, like the SSH test, sets that mode before the check and never after it. A lint guard in `tests/unit/lint-guards/saved-login-checked-config.test.ts` checks that.

**Backup encryption** (encryption profiles) protects backup files with user-managed keys. `createEncryptionProfile(name)` generates a 32-byte key and stores it encrypted with the system key.

```
Dump to temp file -> per entry: compression (optional) -> AES-256-GCM -> into the .tar -> upload
                                                   |
                     keys derived per archive by HKDF from the profile key and a fresh salt
```

Entry encryption lives in `src/lib/crypto/entry-cipher.ts`, the key derivation in `kdf.ts`, compression (Gzip or Brotli, no level) in `compression.ts`. An encrypted archive names its entries `d/000001` and encrypts its index too, but `.meta.json` carries the database names in clear. The whole-file streams of `src/lib/crypto/stream.ts`, with `iv` and `authTag` in `.meta.json`, are only written by config backups now and read for older database backups. `BackupMetadata` is defined in `src/lib/core/interfaces.ts`.

## Restore pipeline (`src/services/restore/`)

Runs as a background process with live progress. Split across `preflight.ts` (DB permissions, version compatibility), `pipeline.ts` (download, decrypt, decompress, restore), and `smart-recovery.ts` (auto-matches encryption profiles when metadata is missing).

```typescript
interface RestoreInput {
  storageConfigId: string;
  file: string;
  targetSourceId: string;
  targetDatabaseName?: string;
  databaseMapping?: Record<string, string> | DatabaseMappingEntry[]; // normalized to entries by RestoreService
  privilegedAuth?: { user: string; password: string }; // for CREATE DATABASE
}
```

A version guard rejects restoring a newer dump onto an older server.

## System tasks (`src/services/system/system-task-service.ts`)

Background tasks on cron schedules, defined with their defaults and words in `system-task-definitions.ts`. What each does lives in `system-task-runs.ts`, the Settings page and Run now in `system-task-settings.ts`. Runner infrastructure in `src/lib/runner/system-task-runner.ts`, managed via Settings > System tasks or `POST /api/settings/system-tasks`.

| Task | Default schedule | Enabled | Follows |
| :--- | :--- | :--- | :--- |
| `HEALTH_CHECK` | Every minute | Yes | |
| `STUCK_EXECUTION_CHECK` | Every 5 minutes | Yes | the stuck run timeout, off at `0` |
| `UPDATE_DB_VERSIONS` | Hourly | Yes | |
| `REFRESH_STORAGE_STATS` | Hourly | Yes | |
| `WARMUP_STORAGE_CACHE` | Hourly | Yes | |
| `CHECK_FOR_UPDATES` | Daily midnight | Yes | `general.checkForUpdates` |
| `CLEAN_OLD_LOGS` | Daily midnight | Yes | |
| `SYNC_PERMISSIONS` | Daily midnight | Yes | |
| `CONFIG_BACKUP` | Daily 3 AM | No | `config.backup.enabled`, `config.backup.schedule` |
| `INTEGRITY_CHECK` | Weekly Sunday 4 AM | No | |
| `OPTIMIZE_DATABASE` | Monthly, the 1st at 5 AM | Yes | |

A task that follows a setting has no switch of its own: `getTaskEnabled` and `setTaskEnabled` read and write that setting, so the two never disagree. A schedule is checked with `isValidCron` before it is stored. Every run records its start, length, whether it needs a look and a short result under `task.<id>.lastRun`, and each run function returns that result as a `TaskOutcome`. A task set to run at start runs once in `scheduler.init()`, never from `refresh()`, which runs after every saved job or setting. Run now goes through `startSystemTask`, which answers at once and refuses a task that runs already, and a scheduled start of a task that still runs is skipped (`runForAllTenants`).

Scheduled and internal tasks run as system and bypass permission checks.

`OPTIMIZE_DATABASE` (`database-optimize.ts`) holds new runs back with `beginRunHold()` from `src/lib/server/database-maintenance.ts` and waits up to an hour for the running ones before its VACUUM. The hold only stops the queue, while the maintenance flag of the VACUUM itself also skips system tasks and refuses restores.

## Health checks (`src/services/system/healthcheck-service.ts`)

Ticks every minute and checks only the connections that are due: one that is not `ONLINE` every minute, one that passed after its interval (`healthCheckIntervalMinutes` in its metadata, or the setting under General, 5 minutes). Each starts at its own second of the minute, from a hash of its id inside the window under General, so the logins of SSH checks keep away from cron jobs at second 0. Rules in `src/lib/core/health-pacing.ts`, Run now checks everything at once. Writes `HealthCheckLog` records (`ONLINE` / `DEGRADED` / `OFFLINE`, latency in ms). Uses `ping()` first, falls back to `test()`. Max 5 concurrent checks. Every check over SSH is a login, which opens a PAM session whatever the client does, so a new task that logs in to a server keeps its logins rare too. Offline notifications are deduplicated with a 24 h cooldown. History via `GET /api/adapters/[id]/health-history`.

## Integrity and verification

- **Post-upload** (`src/services/storage/verification-service.ts`): SHA-256 and MD5 of every `.tar` are stored in `.meta.json`. `03-upload.ts` checks the copy right after the upload on Local Filesystem always, on other destinations only while the setting `backup.postUploadVerify` is `true`, which no page writes yet. S3, Google Drive, OneDrive and Local compare stored checksums, the others download the file.
- **Per dump**: the index of the archive holds the SHA-256 of every dump, checked on restore and by the Recovery Kit.
- **Periodic** (`src/services/backup/integrity-service.ts`): weekly `INTEGRITY_CHECK` task, disabled by default. Jobs mode checks only files linked to enabled jobs, destinations mode scans all storage. Filters for already-passed files, max age, and max size. It checks each tenant from `tenantsToCheck()` in a run of that tenant, see `system-task-runs.ts`.

## Storage alerts (`src/services/storage/storage-alert-service.ts`)

Per-destination alerts: usage spike (growth over X%), storage limit (total size over threshold), missing backup (nothing new in N hours). Notifies once on trigger, re-notifies after the reminder of its event while still active (24 h by default, never with the reminder at `0`), resets automatically when resolved.

## Notifications

Defined in `src/lib/notifications/` - `types.ts` holds the `NOTIFICATION_EVENTS` map, `events.ts` holds `EVENT_DEFINITIONS`.

**Global events** (configurable system-wide under Settings > Notifications, each with its name, default and default reminder in `EVENT_DEFINITIONS`):

| Category | Events |
| :--- | :--- |
| Auth | `USER_LOGIN`, `USER_CREATED` |
| Restore | `RESTORE_COMPLETE`, `RESTORE_FAILURE` |
| System | `CONFIG_BACKUP`, `SYSTEM_ERROR` |
| Storage | `STORAGE_USAGE_SPIKE`, `STORAGE_LIMIT_WARNING`, `STORAGE_MISSING_BACKUP`, `AIRGAP_SKIPPED` |
| Updates | `UPDATE_AVAILABLE` |
| Backup | `INTEGRITY_CHECK_FAILURE` |
| Health | `CONNECTION_OFFLINE`, `CONNECTION_ONLINE`, `DB_VERSION_CHANGED` |

**Per-job events** (`BACKUP_SUCCESS`, `BACKUP_PARTIAL`, `BACKUP_FAILURE`) are deliberately **not** in `EVENT_DEFINITIONS`. They are configured per job (Job > Notify tab), their templates live in `src/lib/notifications/templates/backup.ts`, and the runner fires them from `04-completion.ts` with the data of `steps/notification-data.ts`.

**The mail** of every notification is `renderNotificationEmail()` in `src/components/email/`, tables and inline styles with a dark mode sheet. Its icons are PNGs under `docs/public/email/`, drawn by `pnpm email:icons` from the lists in `email-icons.ts`, since mail clients draw no SVG.

## Config backup (`src/lib/runner/config-runner.ts`)

`CONFIG_BACKUP` system task uploads a copy of the whole database (`createConfigCopy` in `src/services/config/database-copy.ts`), gzipped and always encrypted with the key picked for it, as `config_backup_<time>.db.gz.enc`. The copy leaves sign-ins and caches out, the history without Include the history, and carries `ENCRYPTION_KEY` and `BETTER_AUTH_SECRET` in a row that only ever exists in a copy. Disabled by default.

A restore checks a copy first (`restore-flow.ts`: integrity, no migration this version does not know, its keys), only from a destination of the home tenant and with a key of the home tenant, then lays it beside the live database as `restore-pending.db` and restarts. `scripts/apply-pending-restore.js` swaps it in before `prisma migrate deploy`, keeping the old database as `dbackup.db.before-restore`. A copy from an instance with other keys is encrypted again by `copy-rekey.ts`, which searches the copy for encrypted values instead of listing columns, so a new table needs no code there.

JSON files of older versions still restore through `importConfiguration()`, which checks every link before it writes, drops one to a record neither in the file nor here and returns a note for each kind of change. A foreign key error during a restore is a bug. See `docs/developer-guide/advanced/config-backup.md`.

Its files share a destination with the backups of jobs: a job is never called like `config-backups` (`isConfigBackupFolderName`), and whatever counts or deletes backups of a job leaves a file of the configuration backup alone, by `isConfigBackupPath` or a `.meta.json` with `sourceType: "SYSTEM"`. A local path that reaches the folder of the database, of the TLS certificate, the temporary folder or the folder of the configuration backup is for a platform admin with a session only, and no run reads or writes one, the folder of a job and of its chain below a destination included (`src/lib/adapters/own-data.ts`, `jobFolderRefusal`), so a new way to add, try or use a Local Filesystem, a local SQLite file or a SQL Server shared folder goes through `assertOffOwnData` or `resolveAdapterConfig`, and a new task that lists every destination asks `scanRefusal`. A job name with a `.` or `..` folder is refused everywhere a job gets a name (`isUnsafeJobFolderName`). A restore writes no file in a `config-backups` folder, named `config_backup_*` or ending in `.meta.json` for anyone but a platform admin with a session (`restoredFileRefusal`, with the caller in `FileRestoreInput.caller` and `RestoreInput.caller`, which `RestoreService` sets), and the configuration restore takes only an encrypted file from a destination (`isStoredEncrypted`), from any destination of the home tenant, since after a reinstall the old one comes back under a new id.

## Recently deleted (`src/services/trash/`)

Deleting an encryption key, a credential profile, a connection, a job or a user keeps a snapshot of the record and everything that cascades from it in `DeletedRecord`, in the transaction of the delete, unless `permanently`. The delete functions of those services take `DeleteOptions` (`permanently`, `by`), the routes read `?permanently=true` or `permanently` in a bulk body. A restore creates the rows again under their old ids and drops links to what is gone with a note. The actions in `src/app/actions/settings/trash.ts` check the permission of every row they touch, stored with the row, and only a platform admin handles the account of a platform admin, of a platform group or of someone who also worked in another tenant (`superAdminOnly`). Restoring, purging and deleting `permanently` also need `TRASH_ADMIN_PERMISSION` (`tenant-settings:write`), so someone who may only delete a record cannot make that final. An account deleted `permanently` checks it in the tenant its entry would wait in, or asks a platform admin for one that would be `superAdminOnly`, both from `accountTrashPlace` in `trash/account-place.ts`, which the snapshot uses too. Undo needs no more than the kind's right, for the viewer's own delete of the last 5 minutes. The snapshot of an account waits in its one tenant when it worked there alone, without a platform role, a platform group or an API key elsewhere, and in the home tenant with `superAdminOnly` otherwise, never by the tenant that deleted it, so Undo of one's own delete of an account reads it in every tenant (`latestAccountEntries`, `mayRestoreAccount`). The groups of the snapshot of an account cap who restores it, under any email, or purges it, like the live account (`heldGroupBeyond`): `trashAccountCaps` and `groupBeyondRefusals` in `trash/account-groups.ts` look each group up in the tenant of its membership, a group deleted since counts for nobody, and a batch refuses only those rows with `GROUP_BEYOND_ACCOUNT_REFUSAL`. A restored job meets the name rules of a save, `assertJobFolderName` in `jobs/job-folder-rules.ts`. A new table that cascades from one of the five belongs in its snapshot in `trash-snapshot.ts`, or a restore loses it. The assignments of a shared server do not cascade, they hang off its `SharedServer`, which keeps the name of a deleted connection for its customers. The retention is `deletedItems` under Data retention, 30 days by default.

## Credential profiles (`src/services/auth/credential-service.ts`)

Reusable named credential sets encrypted with the system key. Types: `USERNAME_PASSWORD`, `SSH_KEY`, `ACCESS_KEY`, `TOKEN`, `SMTP`, `WEBHOOK`, `OAUTH`. Assignable to multiple adapters as primary or SSH credentials.

## SSO / OIDC

```
src/lib/adapters/oidc/                    Provider adapters
src/services/sso/oidc-provider-service.ts CRUD for SSO providers
src/services/sso/oidc-registry.ts         The adapters the dialogs offer
src/services/sso/oidc-discovery.ts        Checks the fields of a type and reads its endpoints
src/lib/auth/sso-guard.ts                 Refuses a provider that is off and unwanted sign-ups, places new people in a group
```

Run `ls src/lib/adapters/oidc/` for the providers. A new provider implements the `OIDCAdapter` interface with `inputs` (form fields), `inputSchema` (Zod), and `getEndpoints()`, calls `validateOutboundUrl` before it fetches, registers in `OIDC_ADAPTERS`, and gets a logo in `src/components/oidc/provider-logos.ts`. The `SsoProvider` model stores encrypted `clientId` / `clientSecret`, endpoints, a domain for email-based matching and the group of new people.

The Prisma client decrypts `clientId`, `clientSecret` and `oidcConfig` on every read of `ssoProvider`, so a whole row holds the secret in plain text. A read whose result leaves the server selects its fields like `PROVIDER_SELECT` in `sso-providers-model.ts`, and never `clientSecret` or `oidcConfig`. Whatever the browser sends to better-auth, like `requestSignUp`, is checked against the saved provider in `sso-guard.ts`. See `docs/developer-guide/advanced/sso.md`.
