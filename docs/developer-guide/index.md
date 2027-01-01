# Developer Guide

Welcome to the DBackup Developer Guide. This section covers architecture, contribution guidelines, and how to extend the application.

## Overview

DBackup is built with:

- **Server**: [Fastify](https://fastify.dev) on Node.js, TypeScript
- **Frontend**: React with [Vite](https://vite.dev) and [TanStack Router](https://tanstack.com/router)
- **UI Components**: [Shadcn UI](https://ui.shadcn.com)
- **Styling**: Tailwind CSS
- **Database**: SQLite via Prisma ORM
- **Authentication**: better-auth

## Project Structure

```
src/
├── client/           # Browser side: router, how the pages read their data and call the actions
├── server/           # Fastify server: documents, API routes, data and actions of the pages
├── components/       # React components, the pages in components/pages
├── lib/
│   ├── adapters/     # Database, Storage, Notification adapters
│   ├── core/         # Interfaces and types
│   └── runner/       # Backup execution pipeline
└── services/         # Business logic layer
```

## Quick Start

### Prerequisites

- Node.js 24
- pnpm 10
- Docker (for testing)

### Setup

```bash
# Clone repository
git clone https://github.com/Skyfay/DBackup.git
cd DBackup

# Work from dev, which holds everything finished since the last release
git checkout dev

# Install dependencies
pnpm install

# Configure environment
cp .env.example .env
# Edit .env with your settings

# Start development server, which applies the database migrations first
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### Testing

```bash
# Run unit tests
pnpm test

# Start the dev lab and fill the dev database with it, see Dev Lab
pnpm lab:up && pnpm lab:seed
```

## Architecture Principles

### Four-Layer Architecture

1. **Server** (`src/server`) - Who gets in, validation and the call of a service
2. **Service Layer** (`src/services`) - Business logic
3. **Adapter System** (`src/lib/adapters`) - External integrations
4. **Runner Pipeline** (`src/lib/runner`) - Backup execution

### Key Rules

- **Actions delegate to Services** - No business logic in actions
- **Adapters are pluggable** - Follow interface contracts
- **Streaming architecture** - Efficient memory usage
- **SSH exec over tunneling** - Database tools run remotely via SSH, output streams back
- **Permission checks everywhere** - RBAC enforcement

## Contributing

### Branches and Pull Requests

| Branch | What it holds |
| :--- | :--- |
| `main` | The released code. Each release merges `dev` into `main` and is tagged `vX.Y.Z` |
| `dev` | Everything that is finished, waiting for the next release |
| Feature branches | One feature or fix each, branched off `dev` |

Pull requests go into `dev`, never into `main`. Only the maintainer merges `dev` into `main` for a release.

```bash
git checkout dev
git pull
git checkout -b feat/short-description
# ... commit your work
git push -u origin feat/short-description
# then open the pull request with dev as its base
```

Every pull request into `dev` or `main` runs lint, type check, unit tests and the docs build.

### Releasing

Only the maintainer releases. DBackup uses the shared release flow of [Skyfay Workflows](https://github.com/Skyfay/Workflows), configured in `.github/release.json`:

1. Every pull request gets exactly one `changelog: …` label and a title `<scope>: <Text>`, which becomes its line in the release notes. The **Changelog / Label and title** check refuses a pull request without them. The rules are in the [AGENTS.md of Skyfay Workflows](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md).
2. After every merge into `dev` the release bot keeps the preparation pull request `skyfay/release-next` at the next version, with the notes as a preview in its description. A `release: major`, `release: minor` or `release: patch` label on it picks another version. Before merging it, `pnpm codeql:check` lists the CodeQL alerts open on `dev` that `main` does not have.
3. Merging the preparation pull request opens the release pull request from `dev` into `main`. Merge it with a merge commit, not a squash, so both branches keep their history.
4. On `main` the release workflow runs Validate again, builds the images for amd64 and arm64 and starts each app image once, waits for the approval of the environment `production`, pushes the images to Docker Hub and GHCR and publishes the GitHub release, which creates the tag. The docs changelog page shows it as soon as it is published.

`pnpm release:preview` prints the version and notes the next release would get. **Actions > Release > Run workflow** runs a dry run that builds everything and publishes nothing.

### Beta Releases

A beta previews the next release, like `4.1.0-beta.1`. The label `release: beta` on the preparation pull request makes the next version a beta, counted from the existing tags, and it is released through `main` like any release. The images get `v4.1.0-beta.1` and `beta`, never `latest` or `v4`, and the CI image and the README on Docker Hub stay those of the last release. The GitHub release is a pre-release whose notes list the pull requests since the tag before it.

Every suffix counts as a preview, but only `beta.N` is counted up, and the update notice of an instance on a beta offers the newer betas and the release, compared by their numbers. An instance on a release never sees a beta.

A migration that shipped in a beta never changes again, since instances on the beta applied it already. A change to its tables goes into a new migration.

### Code Style

- TypeScript strict mode
- ESLint configuration
- kebab-case file names

### PR Guidelines

1. Create a feature branch off `dev`
2. Write tests for new features
3. Update documentation
4. Run `pnpm validate` and `pnpm run build` before submitting
5. Open the pull request against `dev`

Security vulnerabilities are never reported in a pull request or an issue. See [SECURITY.md](https://github.com/Skyfay/DBackup/blob/main/SECURITY.md).

### Commit Messages

Write the subject in imperative English without a type prefix, like `Add the MongoDB adapter`. Commits never reach the release notes, the title of the pull request does, see [Pull request titles](https://github.com/Skyfay/DBackup/blob/dev/CONTRIBUTING.md#pull-request-titles).

## Key Documentation

- [Architecture](/developer-guide/architecture) - System design details
- [Adapter System](/developer-guide/core/adapters) - How adapters work
- [Runner Pipeline](/developer-guide/core/runner) - Backup execution flow
- [Icon System](/developer-guide/core/icons) - Iconify icon mapping for adapters
- [Logging System](/developer-guide/core/logging) - System logger, custom errors, execution logs
- [Download Tokens](/developer-guide/core/download-tokens) - Temporary download links for wget/curl
- [Checksum & Integrity](/developer-guide/core/runner#checksum-verification) - SHA-256 verification throughout the backup lifecycle
- [Testing Guide](/developer-guide/reference/testing) - Writing tests

## Package Manager

Always use `pnpm`:
```bash
pnpm install
pnpm add package-name
pnpm test
```

## Environment Variables

See **[Environment Reference](/developer-guide/reference/environment)** for all variables and **[Installation Guide](/user-guide/installation)** for Docker setup.
