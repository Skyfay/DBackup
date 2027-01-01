# Contributing to DBackup

Contributions are welcome! Before submitting a pull request, please:

1. Check existing issues and discussions to avoid duplicates
2. Send a bug fix straight as a pull request, without an issue. Describe the bug, how you reproduced it and how you tested the fix in the pull request itself
3. Open an issue first for a new feature, a larger change or anything that needs a discussion before code is written, and wait for an answer there before you start the pull request
4. Never open an issue and a pull request for the same change
5. More information can be found in the [Developer Guide](https://docs.dbackup.app/developer-guide/) for setup instructions

Small fixes (bug fixes, language translations, typos, documentation improvements) can be submitted directly as PRs.

## Branches

| Branch | What it holds |
| :--- | :--- |
| `main` | The released code. Each release merges `dev` into `main` and is tagged `vX.Y.Z` |
| `dev` | Everything that is finished, waiting for the next release |
| Feature branches | One feature or fix each, branched off `dev` |

**Pull requests go into `dev`, never into `main`.** Branch off `dev`, and open the pull request against `dev`. Only the maintainer merges `dev` into `main` for a release.

## Development Setup

### Prerequisites

- Node.js 24, the version CI and the Docker image use
- pnpm 10
- Docker (for the dev lab, see the Dev Lab page of the developer guide)

### Getting Started

```bash
git clone https://github.com/Skyfay/DBackup.git
cd DBackup
git checkout dev
pnpm install
cp .env.example .env  # Edit with your secrets
pnpm dev              # Applies pending DB migrations automatically on startup
```

This starts the Next.js development server at `http://localhost:3000`.

Start your work on a branch of its own:

```bash
git checkout -b fix/short-description dev
```

Working from a fork, add this repository as `upstream` and branch off `upstream/dev`, so your branch starts from the newest state.

### Project Structure

```
src/
  app/         # Next.js App Router (pages)
  server/      # Fastify server in front of Next.js, with the API routes and the actions of the pages
  client/      # How components call the actions
  components/  # Shared UI components (Shadcn UI)
  lib/         # Core logic: adapters, runner pipeline, auth, crypto
  services/    # Business logic layer
  hooks/       # React hooks
prisma/        # Database schema and migrations (SQLite)
tests/         # Unit and audit tests
lab/           # Dev lab: test databases, storage servers and the seed
docs/          # VitePress documentation
```

### Commands

```bash
pnpm dev                # Start development server
pnpm build              # Production build
pnpm validate           # Lint, type check and unit tests
pnpm test               # Run unit tests (vitest)
pnpm lint               # Run linters
pnpm type               # Run TypeScript type checks
```

## Guidelines

### Code

- Write TypeScript, no `any` unless absolutely necessary
- Keep functions small and focused
- No unnecessary abstractions - if it is used once, inline it
- Follow the 4-layer architecture: App Router → Services → Adapters → Runner
- Services live in domain subdirectories under `src/services/` (e.g., `backup/`, `restore/`, `auth/`, `system/`)

### Commits

- Write the subject in imperative English without a type prefix, like `Add Pushover as a notification channel`. Commits never reach the release notes, the pull request title does
- Keep commits focused on a single change

### Pull Requests

- Open it against `dev`. A pull request against `main` is retargeted or closed
- One feature/fix per PR
- Include tests for new functionality
- Update documentation if relevant
- Title it as the line of the release notes, see [Pull request titles](#pull-request-titles)
- Ensure all CI checks pass. Every pull request into `dev` or `main` runs lint, type check, unit tests and the docs build

## Pull request titles

The title of a pull request is copied into the release notes, so it describes the change for someone who runs DBackup. There is no changelog file to edit. It has two parts, `<scope>: <Text>`, like `notifications: Add Pushover as a notification channel`. The scope tells which part changed and groups the lines of the notes. A maintainer adds one `changelog: …` label, which says what kind of change it is (feature, fix, ...).

### Scopes

| Scope | What it covers |
| :--- | :--- |
| `sources` | Database and file sources and their adapters |
| `storage` | Storage destinations, their adapters and the storage explorer |
| `backup` | Running backups: dumps, compression, encryption, retention |
| `restore` | Restoring backups |
| `jobs` | Jobs, schedules and the run history |
| `health-checks` | The connection health checks |
| `notifications` | Notification channels and their adapters |
| `ssh` | SSH mode and SSH connections |
| `auth` | Sign-in, users, groups, permissions and SSO |
| `credentials` | The credential vault |
| `api` | The REST API, API keys and the CI image |
| `ui` | What spans the app: design, dashboard, navigation, settings |
| `self-hosting` | The Docker image, its settings, DBackup's own database and updates |
| `docs` | Documentation |
| `website` | The website dbackup.app |

Only with the label `changelog: internal`, for changes nobody using DBackup notices:

| Scope | What it covers |
| :--- | :--- |
| `ci` | GitHub Actions |
| `tests` | Unit and end-to-end tests |
| `release` | Release notes and tooling |
| `repo` | README, CONTRIBUTING and other repository files |
| `refactor` | Code changes nobody notices |

The scope `deps` belongs to `changelog: dependencies` only. Pick the scope where a user notices the change. When it touches several, take the main one, or split the pull request. The list lives in [`.github/release.json`](.github/release.json).

### The text

- Imperative English starting with a capital letter, like a commit subject: "Add …", "Show …", "Fix …", "Let …".
- Say what a user notices, not how it is built (files, functions, workflows, libraries).
- No type prefix (`feat:`), no tag in brackets, no full stop. The `Changelog` check refuses these and unknown scopes.
- For a fix, name what was wrong from the user's side.
- If one line cannot say it, keep the title short and add a `## Changelog` section with one bullet per change to the description. Its bullets replace the title in the notes.
- An issue the pull request resolves goes on a line `Issue: #123` in the description, never `Fixes #123`. Issues are closed by hand.

| Instead of | Write |
| :--- | :--- |
| `feat: pushover notifications` | `notifications: Add Pushover as a notification channel` |
| Refactor SMB client | `storage: Report a failed SMB folder creation before the upload` |
| Fix bug in retention.ts | `backup: Keep the newest backup when a retention rule would remove all of them` |
| Update docs | `docs: Explain the SSH login DBackup needs on the server` |

Maintainers adjust the title or add the `## Changelog` section of a contributor's pull request before merging it. The full rules are in the [AGENTS.md of Skyfay Workflows](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md).

## AI-assisted contributions

Using AI for code or issues is fine. What matters is that you checked the result yourself before anyone else has to.

- Only report what you reproduced on a real setup, not what reading the code suggests
- Test a pull request against a real database or storage server before you open it, and say in its description how you tested it
- Open issues through the web interface with one of the templates. A few at a time are fine, but not a whole batch within an hour

Issues and pull requests that were not tested, or arrive in such a batch, are closed without a review.

## Security

If you discover a security vulnerability, **do not** open a public issue or pull request. See [SECURITY.md](SECURITY.md) for how to report it privately.