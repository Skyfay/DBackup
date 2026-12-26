# End-to-End Tests

Playwright against the Docker image of this checkout. The commands, the families and how CI runs them are in the section End-to-End Tests of [testing.md](../docs/developer-guide/reference/testing.md).

```bash
pnpm test:e2e                          # Build the image, start what the families need, run every project
pnpm test:e2e --project ui             # One project, setup runs first by itself
E2E_FAMILIES=mysql,ui pnpm test:e2e    # Start and run only these families, ui for the browser tests
```

`E2E_NO_BUILD=1` uses the image built already, `E2E_KEEP=1` leaves DBackup and the restored databases in place to look at them, `E2E_PORT` moves it from port 3300.

## How it fits together

- DBackup runs as the service `app` of `lab/compose/e2e.yml` in the Compose project of the dev lab, and reaches every server by its service name. `support/global-setup.ts` builds the image and starts everything. Afterwards it removes DBackup, the lab keeps running.
- The tests reach DBackup at `http://localhost:<E2E_PORT>`, never at the address of the Docker host, since a passkey needs a secure context and a domain. With a remote Docker host `support/forward.ts` forwards the port. A server of the lab, like Mailpit, is reached at `lab.docker.address`.
- The project `setup` creates the first account, lifts the rate limits, makes the Vault key `E2E key` and saves the session every other project uses.
- `ui` drives the browser. Each family of `support/targets.ts` runs the specs whose test names carry its tag, `[family]`, and is a job of the CI matrix. `cloud` needs `E2E_D1_ACCOUNT_ID` and `E2E_D1_TOKEN` and skips without them.
- In CI the job Changes of `validate.yml` skips the tests for a pull request into `dev` that only touches paths in its `SKIP` pattern.
- What an engine looks like, its login, its source config and how its tools read a database, comes from its file under `lab/src/engines/`. A test never repeats that.

## Rules

- Go through `support/app.ts` for the API. The routes answer in different shapes, and it retries a 429.
- Every name a test makes comes from `unique()`. Nothing is reset between tests, and a restored database is dropped in `finally`.
- Select by role and accessible name with `exact: true`, since "Name" also finds "Username". Scope to the dialog. A page without records shows its New button twice, so take `.first()`.
- The pages show a successful run as "Done", the API says `Success`.
- A test that needs a Vault key uses `E2E key`, one can only be made on its page.
- Never work around the rate limits with headers.
- A bug the tests found that is not fixed yet goes into `knownBug` of its target. Its test runs as `test.fail()` and turns red once the bug is gone.
- A service that does not start on this machine for a reason outside DBackup skips its tests through `skipWhenUnavailable`. In CI the same fails the run.
- Files inside DBackup are made through `inApp`, a SQLite source in local mode through `sqliteInApp`.
- A new engine is a target in a family of `support/targets.ts`, a new family also a job in the matrix of `validate.yml`. A unit test compares them.

## Sign-in and tenants

- The sign-in specs make a person of their own per test through `support/auth.ts`, never a second factor or a passkey on the shared admin. better-auth limits `/sign-in/*` and `/two-factor/*` on its own, which Settings does not lift, so every such request goes through `paced` and the specs end with `quietLimits`.
- The SSO specs sign in through Dex, which knows a fixed client and fixed people. Each attempt of a retry takes its own (`dexProviderId`, `dexPerson`), and its client redirects to port 3300 only, so another `E2E_PORT` skips them. A new person or redirect URI goes into the inline config of Dex in `e2e.yml`.
- The tenant specs go through `support/tenants.ts`, with a browser per person. With a second tenant a platform admin starts in All tenants, which changes nothing, so a spec that creates a tenant calls `keepSharedSessionHome` to keep the shared session in the home tenant.
