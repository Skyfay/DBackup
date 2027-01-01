# DBackup

Self-hosted web app for automating database and file backups with encryption, compression, and retention policies. Built with **Next.js 16 (App Router)**, **TypeScript**, **Prisma** (SQLite), and **Shadcn UI**.

No list of adapters in a doc is complete. Run `ls src/lib/adapters/{database,storage,notification}/` before you say what is supported.

## Guide map

Claude Code loads the nearest `CLAUDE.md` when you touch files in a directory. Read the matching guide before working in that area:

| Working on | Guide |
| :--- | :--- |
| Services, actions, API routes, runner pipeline | [src/CLAUDE.md](src/CLAUDE.md) |
| UI components and the design system | [src/components/CLAUDE.md](src/components/CLAUDE.md) |
| Dashboard pages and their look | [src/app/dashboard/CLAUDE.md](src/app/dashboard/CLAUDE.md) |
| Database, storage, or notification adapters | [src/lib/adapters/CLAUDE.md](src/lib/adapters/CLAUDE.md) |
| Wiki pages | [docs/CLAUDE.md](docs/CLAUDE.md) |
| Marketing website (dbackup.app) | [website/CLAUDE.md](website/CLAUDE.md) |
| Unit and audit tests | [tests/CLAUDE.md](tests/CLAUDE.md) |
| End-to-end tests (Playwright) | [e2e/CLAUDE.md](e2e/CLAUDE.md) |

## Non-negotiable rules

1. **Package manager is `pnpm`.** Never `npm install` or `yarn`. Prisma CLI calls go through `npx prisma ...`.
2. **Never use `console.log` / `console.error` / `console.warn`.** Use the logger from `@/lib/logging/logger`. This holds in Client Components too.
3. **Every pull request is a line of the release notes.** It gets exactly one `changelog: …` label and a title `<scope>: <Text>`, by the rules in [Releases and pull requests](#releases-and-pull-requests).
4. **Typography**: No semicolons in text. Use a comma, or start a new sentence where a comma does not fit. This holds for docs, user-facing strings in every language, code comments, commit messages and pull requests, not for code. No em dashes either, use a hyphen.
5. **Language**: all code, comments, and documentation in English.
6. **Never run `prisma migrate dev` while `pnpm dev` is running**, and never use `prisma db push`. See [Prisma migrations](#prisma-migrations).
7. **Every action and API route starts with a permission check.** See [src/CLAUDE.md](src/CLAUDE.md).
8. **Commit on the feature branch, never push or merge on your own.** Commit finished work with `git commit` once `pnpm validate` passes, in the style of `git log` (an imperative subject, no prefix). Never add a `Co-Authored-By` trailer or any other AI attribution. Never run `git push` or `git merge` unless the maintainer asks for it in that conversation, never commit on `dev` or `main`, and never force-push without asking first.
9. **Branches: feature branch, then `dev`, then `main`.** Work happens on a feature branch off `dev`, its pull request goes into `dev`, and a release merges `dev` into `main`. A pull request or a base branch suggested to anyone points at `dev`, never at `main`.

## Architecture (5 layers)

```
src/server/       The Fastify server every request reaches first, with the routes of the API, the data of the pages and their actions - NO business logic
src/app/          The addresses of the pages, each a line that names its component - NO code
src/client/       How the browser reads the pages and calls the actions, only types from src/server
src/services/     All business logic, organized by domain          <- core
src/lib/adapters/ Plugin system for databases, storage, notifications
src/lib/runner/   Step-based backup execution pipeline
```

An action or API route that contains business logic is a bug. Move it into `src/services/`. Nothing under `src/app` or `src/server` imports `@/lib/prisma`, and nothing under `src/lib`, `src/services` or `src/server` imports Next.js except `src/lib/server/request-headers.ts`. Two lint guards check both.

## Tenants

Every connection, job, run, key, template, API key and log belongs to one tenant, and a Prisma extension narrows every query to the tenant of the code that runs now (`src/lib/tenant/`). Read [docs/developer-guide/advanced/tenants.md](docs/developer-guide/advanced/tenants.md) before touching data access. The rules that bite:

- A request finds its tenant by itself, through the session or the API key. Code outside a request (scheduler, queue, system tasks, startup, scripts) runs in `runAsTenant(id, fn)` or `runAsSystem(fn)`, or its query throws `TenantScopeError`. In the system scope a create of a tenant model names its `tenantId` itself.
- A new model that holds data of a customer gets `tenantId`, goes into `TENANT_MODELS` (or `CHILD_MODELS` when it hangs off a parent), and the isolation test in `tests/unit/tenant/tenant-isolation.test.ts` covers it. A model of the whole instance (settings, users, sign-in providers) stays global. Groups belong to a tenant like its data.
- The filter narrows queries, it does not check the ids a write links to. A write that links records checks them with `assertOwnRecords`. Raw SQL skips the filter: select ids only and read the rows through the client.
- A cache in memory or in a global setting that holds data of tenants is keyed by tenant or filtered on the way out, see `src/services/dashboard/cache.ts` and `getStorageVolume`.
- A platform admin (`User.platformRole`) passes every check in every tenant. A platform group (`User.platformGroupId`) adds rights on the platform (`PLATFORM_ONLY_PERMISSIONS`, never held by a group of a tenant) and rights in the tenants of its scope, both in `ctx.permissions`. Every tenant has its own groups, and a user holds one of them per tenant through `TenantMembership`. A lookup of a group for another tenant runs in `runAsTenant` of that tenant. Nothing checks a group by its name, the group with every permission of a tenant is `Group.fullAccess`.
- Someone in All tenants (`ctx.allTenants`, no `tenantId`) reads every tenant and writes none, the scope `all` refuses it. How a page handles that is under All tenants in [src/app/dashboard/CLAUDE.md](src/app/dashboard/CLAUDE.md).

## Commands

```bash
pnpm dev                  # Dev server - auto-applies pending migrations on startup
pnpm validate             # Lint + typecheck + unit tests (scripts/validate.sh), no build
pnpm test:e2e             # End-to-end tests: the image of this checkout beside the dev lab (Playwright)
pnpm api:reference        # Write the API reference from the routes, see docs/developer-guide/core/server.md
pnpm lab                  # Menu of the dev lab commands, lab:status shows what runs and what is missing
pnpm lab:up               # Start the dev lab: test DBs, storage servers, notification receivers
pnpm lab:seed             # Fill the dev DB with the first user and every lab connection and job
pnpm lab:check --run      # Test every lab connection and run every lab job once
pnpm run database:reset   # Reset dev DB from scratch via all migrations (lab:reset also seeds it)
pnpm toolbox              # Menu of the release and maintenance commands, see scripts/toolbox/README.md
```

Docs site and marketing site are separate workspaces: `pnpm docs:dev` (VitePress) and `pnpm website:dev`.

### Prisma migrations

`pnpm dev` runs `prisma migrate deploy` on startup, so the local DB is always current after pulling. No manual step needed.

**Schema changes:**
1. Stop the dev server (Ctrl+C in the node terminal).
2. `npx prisma migrate dev --name <migration-name>`
3. Restart `pnpm dev`.

A migration that shipped in a beta release never changes again, a fix goes into a new one.

Running `migrate dev` against a live dev server can trigger an interactive DB reset, which fights the SQLite file lock and crashes the Node process - often taking VS Code with it. `prisma db push` applies schema changes without a migration file, which desyncs `_prisma_migrations` from the real schema and breaks `database:deploy` in production and for other developers.

## Releases and pull requests

This repository uses the shared release flow of [Skyfay/Workflows](https://github.com/Skyfay/Workflows). Read [AGENTS.md](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md) before you open a pull request or prepare a release. It is the only source for labels, pull request titles, the lines `Issue:`, `Reported-by:` and `Advisory:` in a description, the release preparation pull request and the release pull request into `main`. Never tag or publish a release by hand.

Specific to this repository:
- Scopes, version files (`package.json`, `docs/package.json` and `api-docs/openapi.yaml`) and images are in `.github/release.json`. Prereleases (`vX.Y.Z-beta.N`) are on.
- Images: `skyfay/dbackup` on Docker Hub and GHCR for amd64 and arm64. The CI image from `ci/` is pushed only as `skyfay/dbackup:ci` and only by stable releases.
- A pull request into `main` runs Validate with the end-to-end tests (approval through the environment `e2e`) and the Docker Build of both images (approval through `docker-build`). The release on `main` runs Validate again and waits for the environment `production` before it pushes anything.
- The docs changelog page loads the GitHub releases since v5.1.0 in the browser. `docs/changelog.md` keeps the older releases, never edit it for a new release.
- A step of an unreleased feature, a fix of a bug only an unreleased branch had, and changes to `CLAUDE.md` files and `.claude/` go with `changelog: internal`.

## File conventions

- **Naming**: `kebab-case` (`backup-service.ts`, `user-table.tsx`).
- **Exports**: named exports preferred, no barrel files in `src/components/`.
- **Path alias**: `@/` maps to `src/`.
- **Max file size**: roughly 300 lines, then split. The runner pipeline in `src/lib/runner/steps/` is the reference for how to split.

## Environment variables

Every variable is in [docs/developer-guide/reference/environment.md](docs/developer-guide/reference/environment.md). The app reads the address of a client from `clientAddress()` in `@/lib/core/client-address`, never from `X-Forwarded-For`. The custom server resolves it with `TRUSTED_PROXIES`, and a lint guard checks that.

# This is NOT the Next.js you know

This version has breaking changes - APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (in the website workspace the `next` package of `website/node_modules`) before writing any code. Heed deprecation notices.

`agentRules: false` in both `next.config.ts` keeps `next dev` from writing this into an `AGENTS.md` of its own.
