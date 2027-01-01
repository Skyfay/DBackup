# Testing

Vitest. Unit tests in `tests/unit/`, audit tests in `tests/audit/`, the permission matrix in `tests/permissions/`. All run in `pnpm test` and in CI. The end-to-end tests are in `e2e/`, with their own guide `e2e/CLAUDE.md`.

`pnpm test` watches, `pnpm test:coverage` adds coverage. Config: `vitest.config.ts`. The dev lab lives in `lab/`, its guide is `docs/developer-guide/reference/dev-lab.md`.

## The lab code

Nothing in `lab/src` outside the seed and `check.ts`, and nothing in `e2e/`, imports the app. Prisma opens `DATABASE_URL` when its module loads, so a static import of the app from a command that runs before `.env` is read opens the wrong database. `tests/unit/lab/lab-parts.test.ts` checks it.

## Unit tests

- Mock every external call - network, filesystem, child processes, Prisma.
- A test that needs a real SQLite database migrates a temporary one with `prisma migrate deploy` and opens it with `openCopy`, like `tests/unit/services/trash-round-trip.test.ts`. It runs with `// @vitest-environment node`.
- When mocking `fetch`, the mocked response must match the API convention (`{ success: true, data: ... }`). A mock returning a bare object passes the test and lies about production behavior.
- `describe` and `it` blocks name the business case, not the function. `it("rejects a restore onto an older server version")` beats `it("returns false")`.

## What needs a test

- New adapters - `test()`, `dump()` and `restore()` against a mocked transport, and an end-to-end family in `e2e/` with the engine or destination in the lab.
- Services with branching business logic - retention (GFS), integrity checks, restore preflight.
- New actions and API routes - a row in the permission matrix, see below.
- Bug fixes - a regression test that fails against the old code.

Pure UI rendering and thin action wrappers do not need dedicated tests.

## The permission matrix

`tests/permissions/matrix/` holds one row for every API route and every action, with the rights it needs. Three tests hold the app to it, and a new entry point without a row fails `pnpm validate`:

- `completeness.test.ts` - every entry point has a row, every case an input, and no route or action is written in a form the search would miss.
- `exact-rights.test.ts` - calls every entry point without each of its rights and with exactly those, as a platform admin, with API keys and in All tenants, there also as someone of a platform group. Every write and every connection is stopped and noted. A last test lets the writes through and checks that All tenants changes no tenant. Every answer of a public route is also held against its description in `src/server/reference`, a field that is missing there fails the test.
- `code-rights.test.ts` - a right the code names is needed by a row or explained in `also`.

A route has its row with the names of its address in brackets, `/api/jobs/:id` as `GET /api/jobs/[id]`. The tests send its calls through the whole server, hooks included.

**Adding an entry point:**
1. Write down who should get in as a row in the file of its area, from what the feature is meant to do and not from the check in the code. `types.ts` describes the kinds of rows. When the rights depend on what is asked, like the kind of a connection, give it one case for each. A call that opens a backup by its path gets a case `configBackup`.
2. Run `pnpm vitest run tests/permissions`. An input is made from the path of a route, so many need none. When the message says the work does not begin, write one in `inputs/`, with the records of `extras.ts` and of `tests/unit/tenant/tenant-sweep.ts`.
3. An input that cannot reach the work says why in `stopsEarly`. The test then sees only the checks before that point, so it is the last resort.

When a test fails, decide first whether the row or the code is wrong. A row never changes only to make the test green. The pages and the endpoints of better-auth are not part of the matrix yet.

## Conventions

- Test files sit next to their category in `tests/`, not beside the source file. The tests of `lab/` are in `tests/unit/lab/`.
- No real credentials or production endpoints, ever. Not even commented out. The test values of the lab containers are the exception, they live in `lab/src/engines/` and `lab/src/catalog.ts`.
- Do not assert on log output. Assert on returned values and persisted state.
