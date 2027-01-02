# Environment Variables

Complete reference for all environment variables in DBackup.

→ **[Installation Guide](/user-guide/installation)** for Docker setup and quick start.

## Required Variables

| Variable | Description | Example |
| :--- | :--- | :--- |
| `ENCRYPTION_KEY` | 32-byte hex key for encrypting sensitive data (passwords, API keys), 64 characters of 0-9 and a-f, checked at start | `openssl rand -hex 32` |
| `BETTER_AUTH_SECRET` | Session encryption secret for authentication | `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | **Primary** URL where users access DBackup (for auth redirects) | `https://backup.example.com` |

## Optional Variables

| Variable | Description | Default |
| :--- | :--- | :--- |
| `TRUSTED_ORIGINS` | Additional URLs for accessing DBackup (comma-separated) | - |
| `DATABASE_URL` | SQLite database file path | `file:/data/db/dbackup.db` |
| `SQLITE_WAL_MODE` | Set to `false` to disable SQLite WAL mode | `true` |
| `PORT` | Internal port the server listens on | `3000` |
| `TZ` | Server timezone (for logs and cron scheduling) | `UTC` |
| `TMPDIR` | Temporary directory for backup processing | `/tmp` |
| `LOG_LEVEL` | Logging verbosity level | `info` |
| `DISABLE_HTTPS` | Set to `true` to use plain HTTP instead of HTTPS | `false` |
| `TRUSTED_PROXIES` | Reverse proxies whose `X-Forwarded-For` counts, addresses, CIDR ranges and the keywords `loopback`, `private` and `cloudflare`, comma-separated, or `none`. See [The Address of a Client](/user-guide/installation#the-address-of-a-client) | `loopback` |
| `TRUSTED_PROXY_HEADER` | The header those proxies write the client into, `x-forwarded-for` or `x-real-ip`. The other one is ignored | `x-forwarded-for` |
| `CERTS_DIR` | Directory for TLS certificate and key files | `/data/certs` |
| `DATA_DIR` | Base directory for all persistent data | `/data` |
| `PUID` | User ID the container runs as (for volume permissions) | `1001` |
| `PGID` | Group ID the container runs as (for volume permissions) | `1001` |
| `DBACKUP_AUTO_LOCK` | Set to `1` in the CI image to automatically lock every backup triggered via the API | - |
| `DISABLE_EMAIL_LOGIN` | Set to `true` to switch off password sign-in | `false` |
| `OIDC_AUTO_REDIRECT` | SSO provider ID to redirect to instead of showing the login page | - |
| `NODE_EXTRA_CA_CERTS` | Path of a PEM file with further CAs to trust, like the one of an SSO provider with its own certificate. Node.js reads it at start, see [SSO / OIDC](/user-guide/admin/sso#the-provider-could-not-be-reached) | - |

### Notes

- **BETTER_AUTH_URL** is the primary URL used for authentication redirects (e.g., after login)
- **TRUSTED_ORIGINS** allows access from multiple URLs. Useful when DBackup is accessible via both IP and domain:
  ```bash
  TRUSTED_ORIGINS="https://192.168.1.10:3000,http://localhost:3000"
  ```
  SSO and passkeys still work only at `BETTER_AUTH_URL`
- **PORT** changes the internal port. When using custom ports, set both `PORT` and update your port mapping accordingly
- **DATABASE_URL** has a sensible default and typically doesn't need to be set
- **SQLITE_WAL_MODE** enables [WAL (Write-Ahead Logging)](https://www.sqlite.org/wal.html) mode by default so readers and the writer don't block each other. Set to `false` only if `/data` is on a filesystem that doesn't support WAL's shared-memory locking (e.g. some network shares/NFS mounts) - this falls back to SQLite's default rollback journal
- **TMPDIR** points the staging area for running backups somewhere else. Every backup is built there before it is uploaded, and a file backup needs roughly twice the size of its source, so either mount `/tmp` or set this to a mounted path with enough free space. Leaving it unmounted in Docker fills the container's writable layer
- **TZ** only affects server-side logs. User-facing dates use the timezone from user profile settings
- **PUID/PGID** control which UID/GID the application process runs as. Set these to match your host user (e.g., `PUID=1000 PGID=1000`) to avoid volume permission issues. The entrypoint adjusts the internal user at startup
- **LOG_LEVEL** controls logging verbosity:
  - `debug` - All logs including detailed debugging information
  - `info` - Normal operation logs (default, recommended for production)
  - `warn` - Only warnings and errors
  - `error` - Only errors

## Login Variables

These two live in the environment rather than in the settings UI on purpose: both can lock you out of your own instance, so the lever has to be reachable without logging in.

### `DISABLE_EMAIL_LOGIN`

Set to `true` to reject password sign-in. The login page then offers only SSO and passkeys, and the endpoints are closed server-side rather than just hidden.

Administrators keep creating users and resetting passwords from the Users page, because an account often has to exist before it can link to an SSO identity.

::: warning Order matters on a new instance
There is no bootstrap exception. On a fresh instance, create the first administrator and configure your SSO provider **before** setting this variable - otherwise there is no way to sign in and no way to create an account.
:::

To undo it, remove the variable and restart.

### `OIDC_AUTO_REDIRECT`

Set to the **provider ID** of an SSO provider to send visitors straight to it instead of showing the login page. Find the value under **Users** → **SSO / OIDC**, it is the same ID that appears in the provider's callback URL.

```bash
OIDC_AUTO_REDIRECT=authentik-742
```

The redirect is skipped in two situations, both deliberate:

- **After sign-in fails at the provider.** The error is shown instead, otherwise the failure would loop and hide its own message.
- **Right after signing out.** Without this, the still-valid session at the identity provider signs you straight back in and signing out becomes impossible.

If the ID matches no provider, the provider is disabled or it belongs to a tenant, DBackup logs an error at startup and runs with the redirect switched off - it does not refuse to start, because that would take the instance down exactly when you need to reach the login page.

::: warning No way past it from the browser
While this is set there is no query parameter or key combination that reaches the login form. If the identity provider is unreachable or misconfigured, remove the variable and restart.
:::

## Generating Secrets

### Encryption Key

```bash
openssl rand -hex 32
```

::: warning
Store this key securely. Losing it means losing access to all encrypted data (database passwords, API keys stored in DBackup).
:::

### Auth Secret

```bash
openssl rand -base64 32
```

## Startup Validation

DBackup validates all environment variables at startup using Zod schemas (`src/lib/server/env-validation.ts`).

- **Required variables** (`ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`): Missing or invalid values produce a clear error box in the logs and **abort startup**.
- **Optional variables**: An invalid value (e.g., `backup.example.com` without `https://` in `BETTER_AUTH_URL`, a `PORT` that is no number) is ignored with a warning that names the variable, and its default counts. `TRUSTED_PROXIES` and `TRUSTED_PROXY_HEADER` are the exception, an invalid value of either one stops the start.
- **Empty values**: An optional variable set to nothing, like `LOG_LEVEL=`, counts as not set.
- **Path in `BETTER_AUTH_URL`**: It is cut off with a warning, since DBackup runs only at the root of an address.

Modules of the app read the environment while they load, so `src/lib/server/env-settled.ts` is the first import of `src/server/app.ts` and removes what does not fit before any of them runs.

## Docker Secrets (`_FILE` convention)

DBackup supports the `_FILE` convention for `ENCRYPTION_KEY` and `BETTER_AUTH_SECRET`. Set the corresponding `_FILE` variable to a file path and DBackup reads the secret value from that file at startup - the plaintext value never appears in the process environment or `docker inspect` output.

| Variable | `_FILE` equivalent |
| :--- | :--- |
| `ENCRYPTION_KEY` | `ENCRYPTION_KEY_FILE` |
| `BETTER_AUTH_SECRET` | `BETTER_AUTH_SECRET_FILE` |

The file content is read by `docker-entrypoint.sh` before the Node.js process starts, so `validateEnvironment()` sees the resolved value and all existing validation rules (length, format) apply identically.

**Error handling:**
- File not readable - container exits with an error message
- File is empty - container exits with an error message
- `_FILE` not set - the corresponding plain env var is used as normal

→ See **[Docker Secrets](/user-guide/installation#docker-secrets-_file-convention)** in the Installation Guide for full setup examples (Docker Swarm and Compose).

## Security Best Practices

1. **Never commit secrets** - Use `.env` files excluded from git
2. **Use Docker Secrets** - Prefer `_FILE` variables over plaintext env vars in production
3. **Rotate secrets periodically** - Especially in production
4. **Use strong random values** - Always use `openssl rand`
5. **Restrict file permissions** - `.env` and secret files should be `chmod 600`
6. **Backup your ENCRYPTION_KEY** - Without it, encrypted data cannot be recovered
