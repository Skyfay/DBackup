# Installation

This guide covers all installation methods for DBackup.

## Prerequisites

- Docker Engine 20.10+
- Docker Compose v2+ (recommended)

::: tip Multi-Architecture Support
DBackup images are available for **AMD64** (x86_64) and **ARM64** (aarch64) architectures.

Supports: Intel/AMD servers, Raspberry Pi 4+, Apple Silicon (M1/M2/M3), AWS Graviton
:::

## Docker Installation

::: code-group

```yaml [Docker Compose (Recommended)]
# docker-compose.yml
services:
  dbackup:
    image: skyfay/dbackup:latest
    restart: always
    ports:
      - "3000:3000"
    environment:
      - ENCRYPTION_KEY=${ENCRYPTION_KEY}
      - BETTER_AUTH_SECRET=${BETTER_AUTH_SECRET}
      - TRUSTED_PROXIES=none # No reverse proxy in front. Behind one, set its address here
      - BETTER_AUTH_URL=https://localhost:3000
      # - DISABLE_HTTPS=true  # Use plain HTTP - required behind a reverse proxy
      # - TZ=Europe/Zurich  # Optional: Server timezone
    volumes:
      - ./data:/data              # All persistent data (db, storage, certs)
      - ./backups:/backups        # Optional: used for local backups
      # - ./tmp:/tmp              # Recommended: staging space for running backups, keeps them off the Docker disk
```

```bash [Docker Run]
# Once: write both secrets to .env and keep the file
echo "ENCRYPTION_KEY=$(openssl rand -hex 32)" > .env
echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" >> .env

docker run -d \
  --name dbackup \
  --restart always \
  -p 3000:3000 \
  --env-file .env \
  -e BETTER_AUTH_URL="https://localhost:3000" \
  -v "$(pwd)/data:/data" \
  -v "$(pwd)/backups:/backups" \
  -v "$(pwd)/tmp:/tmp" \
  skyfay/dbackup:latest
```

:::

::: warning Keep both secrets for good
Generate them once and start every new container with the same values, for example after `docker rm` for an update. A new `ENCRYPTION_KEY` leaves every saved login and key unreadable. A new `BETTER_AUTH_SECRET` signs everyone out and breaks two-factor sign-in. Do not put `$(openssl rand ...)` straight into `docker run`, since it makes new values every time the command runs.
:::

### Generate Secrets

Before starting with Docker Compose, generate the required secrets:

```bash
# Generate ENCRYPTION_KEY (32 bytes as hex = 64 characters)
openssl rand -hex 32

# Generate BETTER_AUTH_SECRET
openssl rand -base64 32
```

Create a `.env` file next to your `docker-compose.yml`:

```bash
ENCRYPTION_KEY=your-64-character-hex-key-here
BETTER_AUTH_SECRET=your-base64-secret-here
```

### Start & Access

```bash
docker-compose up -d
```

Access the application at [https://localhost:3000](https://localhost:3000) (accept the self-signed certificate on first visit).

## Environment Variables

| Variable | Required | Description |
| :--- | :---: | :--- |
| `ENCRYPTION_KEY` | ✅ | 32-byte hex string (64 chars, only 0-9 and a-f) for encrypting credentials at rest. DBackup does not start with another value. |
| `BETTER_AUTH_SECRET` | ✅ | Base64 secret for authentication sessions. |
| `BETTER_AUTH_URL` | ✅ | **Primary** URL where users access DBackup, exactly as the browser opens it, `https://` included behind a proxy that serves HTTPS. Used for the sign-in redirects and the session cookie, see [The Address and the Session Cookie](#the-address-and-the-session-cookie). |
| `TRUSTED_ORIGINS` | ❌ | Additional access URLs, comma-separated (see below). |
| `PORT` | ❌ | Internal server port. Default: `3000` |
| `DATABASE_URL` | ❌ | SQLite path. Default: `file:/data/db/dbackup.db` |
| `SQLITE_WAL_MODE` | ❌ | Set to `false` to disable WAL mode. Default: `true` |
| `TZ` | ❌ | Server timezone for logs. Default: `UTC` |
| `TMPDIR` | ❌ | Temp directory for large backups, see [Volume Mounts](#volume-mounts). Default: `/tmp` |
| `LOG_LEVEL` | ❌ | Logging verbosity: `debug`, `info`, `warn`, `error`. Default: `info` |
| `DISABLE_HTTPS` | ❌ | Set to `true` to use plain HTTP. Default: `false` (HTTPS). **Set this when running behind a reverse proxy** - see [Reverse Proxy Setup](#reverse-proxy-setup) |
| `TRUSTED_PROXIES` | ❌ | The reverse proxies whose `X-Forwarded-For` counts: addresses, CIDR ranges and the keywords `loopback`, `private` and `cloudflare`, comma-separated, or `none`. Default: `loopback`, a proxy on the same machine, see [The Address of a Client](#the-address-of-a-client) |
| `TRUSTED_PROXY_HEADER` | ❌ | The header these proxies write the client into: `x-forwarded-for` or `x-real-ip`. Default: `x-forwarded-for` |
| `PUID` | ❌ | User ID the container runs as. Default: `1001` |
| `PGID` | ❌ | Group ID the container runs as. Set it to the host's `docker` group to reach the [Docker socket](/user-guide/sources/docker-volumes). Default: `1001` |
| `DISABLE_EMAIL_LOGIN` | ❌ | Set to `true` to switch off password sign-in, leaving SSO and passkeys. Default: `false` |
| `OIDC_AUTO_REDIRECT` | ❌ | SSO provider ID to redirect to instead of showing the login page. |
| `NODE_EXTRA_CA_CERTS` | ❌ | Path of a CA file in the container that DBackup trusts too, see [A provider with its own certificate](/user-guide/admin/sso#the-provider-could-not-be-reached). |

→ **[Full Environment Reference](/developer-guide/reference/environment)** for advanced configuration.

::: tip Multiple Access URLs
If DBackup is accessible via both IP and domain (e.g., reverse proxy), use `TRUSTED_ORIGINS`:
```yaml
environment:
  - BETTER_AUTH_URL=https://backup.example.com       # Primary URL
  - TRUSTED_ORIGINS=https://192.168.1.10:3000,http://localhost:3000
```
Password sign-in works at each of them. Signing in through a provider and passkeys work only at `BETTER_AUTH_URL`, since the provider sends people back to that address and a passkey belongs to its host name.
:::

::: danger Critical Security Note
**Never lose your `ENCRYPTION_KEY`!** This key encrypts all stored credentials (database passwords, API keys). If lost, you cannot decrypt existing configurations.

Store it securely in a password manager or secrets vault.
:::

## Docker Secrets (`_FILE` convention)

DBackup supports the `_FILE` convention for `ENCRYPTION_KEY` and `BETTER_AUTH_SECRET`. Instead of passing the secret value directly as an environment variable, you point to a file path - DBackup reads the contents at startup.

This is the standard approach for **Docker Swarm secrets** and any file-based secrets manager (Vault Agent, Kubernetes secrets mounted as files).

| Environment variable | Effect |
| :--- | :--- |
| `ENCRYPTION_KEY_FILE=/run/secrets/enc_key` | Reads `ENCRYPTION_KEY` from the given file |
| `BETTER_AUTH_SECRET_FILE=/run/secrets/auth_secret` | Reads `BETTER_AUTH_SECRET` from the given file |

::: tip
If both `ENCRYPTION_KEY` and `ENCRYPTION_KEY_FILE` are set, the `_FILE` value takes precedence.
:::

### Docker Swarm example

```bash
# Create the secrets once
echo -n "$(openssl rand -hex 32)" | docker secret create encryption_key -
echo -n "$(openssl rand -base64 32)" | docker secret create auth_secret -
```

```yaml
# docker-compose.yml (Swarm mode)
services:
  dbackup:
    image: skyfay/dbackup:latest
    environment:
      - ENCRYPTION_KEY_FILE=/run/secrets/encryption_key
      - BETTER_AUTH_SECRET_FILE=/run/secrets/auth_secret
      - BETTER_AUTH_URL=https://backup.example.com
    secrets:
      - encryption_key
      - auth_secret
    volumes:
      - ./data:/data

secrets:
  encryption_key:
    external: true
  auth_secret:
    external: true
```

### Docker Compose (non-Swarm) example

```bash
# Create secret files with restricted permissions
mkdir -p ./secrets
openssl rand -hex 32 > ./secrets/encryption_key.txt
openssl rand -base64 32 > ./secrets/auth_secret.txt
chmod 600 ./secrets/*.txt
```

```yaml
# docker-compose.yml
services:
  dbackup:
    image: skyfay/dbackup:latest
    environment:
      - ENCRYPTION_KEY_FILE=/run/secrets/encryption_key
      - BETTER_AUTH_SECRET_FILE=/run/secrets/auth_secret
      - BETTER_AUTH_URL=https://localhost:3000
    secrets:
      - encryption_key
      - auth_secret
    volumes:
      - ./data:/data

secrets:
  encryption_key:
    file: ./secrets/encryption_key.txt
  auth_secret:
    file: ./secrets/auth_secret.txt
```

## Volume Mounts

| Mount Point | Required | Purpose |
| :--- | :---: | :--- |
| `/data` | ✅ | All persistent data (database and certificates) |
| `/backups` | ❌ | Optional: used for local backups |
| `/tmp` | ❌ | Recommended: staging space while a backup is being built |

::: warning Give `/tmp` its own mount
Every backup is written to a temporary directory first and only uploaded to the destination afterwards. For file backups that needs roughly twice the size of the source, since the tree is staged to disk and the archive is written next to it before either is cleaned up.

Without a mount, all of that lands inside the container's writable layer on the Docker disk, which is usually far smaller than the data being backed up. Mount `/tmp` to a location with enough free space, or point `TMPDIR` at another mounted path.
:::

::: info SQLite WAL mode
DBackup runs its internal SQLite database in [WAL (Write-Ahead Logging)](https://www.sqlite.org/wal.html) mode by default for better read/write concurrency. This creates two extra files next to the database, `dbackup.db-wal` and `dbackup.db-shm`, inside `/data/db`. They are normal and required while the app is running - do not delete them manually. Back up or copy the whole `db` folder together (not just the `.db` file) to avoid losing uncommitted writes, or use **Download Database** under [Settings → General → Database](/user-guide/admin/data-retention#download-database) for a single consistent file. Set `SQLITE_WAL_MODE=false` to disable WAL mode if your storage backend doesn't support it (e.g. some network shares/NFS mounts).
:::

## Health Check

DBackup includes a built-in Docker health check that verifies both the application and database are running:

```bash
# Check container health status
docker ps
# CONTAINER ID  IMAGE             STATUS                 PORTS
# abc123        skyfay/dbackup    Up 5m (healthy)        0.0.0.0:3000->3000/tcp

# Manual health check
curl http://localhost:3000/api/health
```

Response:
```json
{
  "status": "healthy",
  "uptime": 300,
  "database": "connected",
  "memory": { "rss": 120, "heapUsed": 65, "heapTotal": 90 },
  "responseTime": 5
}
```

The health check runs every 30 seconds with a 30-second start period. Docker will mark the container as `unhealthy` if 3 consecutive checks fail.

## Graceful Shutdown

When stopping the container, DBackup **waits up to 5 minutes for running backups and restores to finish** before it shuts down:

```bash
docker stop dbackup          # Sends SIGTERM → waits for running backups to finish
docker compose down           # Same graceful behavior
```

- **Running jobs** get 5 minutes to finish. One that takes longer is cancelled and marked as `Failed`
- The web interface and the API take no more connections meanwhile
- **Pending jobs** in the queue are cancelled and marked as `Failed`
- The scheduler is stopped immediately (no new cron triggers)
- A second `Ctrl+C` / `docker kill` forces immediate exit for emergencies

::: warning Docker Stop Timeout
By default, Docker sends a `SIGKILL` **10 seconds** after `docker stop` - this forcefully kills the process regardless of what it's doing. Since `SIGKILL` cannot be caught by any application, you **must** increase the timeout if your backups take longer than 10 seconds.

**Docker Compose** (recommended - add to your `docker-compose.yml`):
```yaml
services:
  dbackup:
    stop_grace_period: 6m   # Longer than the 5 minutes DBackup waits
```

**Docker CLI**:
```bash
docker stop --time=360 dbackup   # Longer than the 5 minutes DBackup waits
```

Without this setting, Docker will kill the backup process after 10 seconds, even though DBackup is trying to wait for it.
:::

## Reverse Proxy Setup

::: warning Security Recommendation
**We strongly recommend running DBackup only on a local network or behind a VPN.** Exposing this application to the public internet without additional security measures (IP whitelisting, SSO, fail2ban, etc.) increases the risk of unauthorized access to your database credentials and backups.

If public access is required, ensure you have:
- Strong, unique passwords
- Two-factor authentication via SSO (see [SSO Configuration](/developer-guide/advanced/sso))
- Rate limiting and IP restrictions
- Regular security audits
:::

::: warning Set `DISABLE_HTTPS=true` behind a proxy
By default DBackup terminates TLS itself and serves **HTTPS** on port 3000 with a
self-signed certificate. Behind a reverse proxy that is almost never what you want: the
proxy already terminates TLS, and it will refuse the self-signed certificate on the way to
the container - typically as a `502 Bad Gateway`, an SSL handshake error, or an endlessly
loading page with nothing useful in the DBackup log.

Set `DISABLE_HTTPS=true` so DBackup serves plain HTTP, and let the proxy handle
certificates. The examples below all assume this:

```yaml
environment:
  - DISABLE_HTTPS=true
```

Leave it unset only if you point the browser straight at the container, or if your proxy is
configured to talk HTTPS upstream and to accept a self-signed certificate (`proxy_pass
https://...` plus `proxy_ssl_verify off` in nginx, `serversTransport.insecureSkipVerify` in
Traefik).
:::

### The Address and the Session Cookie

`BETTER_AUTH_URL` is the address people open in the browser. Behind a proxy that serves HTTPS, it starts with `https://`, like `https://backup.example.com`, even though the proxy talks plain HTTP to the container with `DISABLE_HTTPS=true`.

DBackup runs only at the root of an address, like `https://backup.example.com`, never under a path like `https://example.com/dbackup`. It cuts a path off `BETTER_AUTH_URL` and says so in the log at the start. When the address differs from the one in the browser, the sign-in is refused until it is corrected or the other address is in `TRUSTED_ORIGINS`.

The session cookie is marked `Secure` (and named `__Secure-better-auth.session_token`), so the browser sends it over HTTPS only, when either of these holds:

- `BETTER_AUTH_URL` starts with `https://`.
- `BETTER_AUTH_URL` is not set and DBackup serves HTTPS itself, which it does unless `DISABLE_HTTPS=true`.

With an `http://` address, the cookie goes out without `Secure`, whatever DBackup serves itself, since a proxy may speak plain HTTP to the browser and HTTPS to DBackup. That is right for plain HTTP, where a browser would drop a `Secure` cookie, but behind a proxy that serves HTTPS it leaves the session cookie open to an unencrypted request. DBackup warns at the start when `BETTER_AUTH_URL` is not set, which makes it assume `http://localhost:3000`, and when it is `http://` with a host other than `localhost` or `127.0.0.1`.

| Setup | `BETTER_AUTH_URL` | `DISABLE_HTTPS` |
| :--- | :--- | :--- |
| Behind a proxy that serves HTTPS | `https://backup.example.com` | `true` |
| Browser straight at the container, the self-signed certificate of DBackup | `https://<host>:3000` | unset |
| Plain HTTP in a trusted network, no TLS anywhere | `http://<host>:3000` | `true` |

A change of the cookie name signs everyone out once, for example after `BETTER_AUTH_URL` moved from `http://` to `https://`.

### The Address of a Client

DBackup counts its [rate limits](/user-guide/features/rate-limits) per client address and writes it into the audit log and the sessions. It reads `X-Forwarded-For` only on a connection from a trusted proxy, and walks it from the right, the end each proxy appends to, up to the first address that is no trusted proxy. A client can put any address at the left end, so that one never counts on its own.

By default only a proxy on the same machine is trusted, `127.0.0.0/8` and `::1`. A proxy in a Docker network or the LAN, and Cloudflare Tunnel, whose `cloudflared` runs in your network, is named with `TRUSTED_PROXIES`, which replaces the default. Besides addresses and ranges it takes three keywords: `loopback` for the default, `private` for every loopback, private and link-local network (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7` and `fe80::/10`) and `cloudflare` for the ranges the edge servers of [Cloudflare](https://www.cloudflare.com/ips/) connect from.

| Setup | `TRUSTED_PROXIES` |
| :--- | :--- |
| DBackup and the proxy on the same host outside Docker, or the container with `network_mode: host` | Leave it unset |
| A proxy on the host in front of the container | The gateway of the Docker network, like `172.17.0.1`, or `private` |
| A proxy in a Docker network or the LAN, also Cloudflare Tunnel | Its address, like `172.18.0.2`, or `private` |
| Cloudflare in front of a proxy on your host, without Tunnel | `private,cloudflare` |
| Cloudflare in front of DBackup itself, without a proxy | `cloudflare` |
| DBackup reached directly, without a proxy | `none` |
| A proxy at a known address | That address, like `10.0.0.5` |
| Another CDN in front of the proxy | `private` and the ranges of the CDN |

Without `cloudflare`, DBackup behind Cloudflare sees the address of an edge server of Cloudflare for every request, so many people share one rate limit and the audit log shows no real client. The ranges are those Cloudflare listed when the version of DBackup came out. Should Cloudflare add one, list it beside the keyword until an update brings it.

```yaml
environment:
  - TRUSTED_PROXIES=private,cloudflare
```

An entry that is no address, range or keyword stops DBackup at the start, with a message that names it. DBackup logs the value it uses when it starts.

DBackup reads one header of the proxy, `X-Forwarded-For` by default, and ignores the other one. A proxy passes on whatever a client sent in a header it does not write itself, so reading both would let a client name its own address. The Nginx example below, Traefik and Caddy all write `X-Forwarded-For`. For a proxy that sets only `X-Real-IP`, set `TRUSTED_PROXY_HEADER=x-real-ip`, which then ignores `X-Forwarded-For`. Without that setting, such a proxy shows its own address for every request. Any other value stops DBackup at the start.

::: tip Devices in the same network
With `private`, a device in one of the private networks that connects to DBackup directly, past the proxy, can still name an address in `X-Forwarded-For`. Set `TRUSTED_PROXIES` to the address of the proxy to rule that out. While `TRUSTED_PROXIES` is unset, DBackup logs a warning the first time it ignores such a header from a private network, with the address it came from and the setting that trusts it.
:::

### Nginx

```nginx
server {
    listen 80;
    server_name backup.example.com;

    # Nginx refuses more than 1 MB without this, the backup of a configuration may have 10 MB.
    client_max_body_size 11m;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

Once the server block serves HTTPS, add `http2 on;` (Nginx 1.25.1 and later). A page loads many small files, which HTTP/2 sends at the same time, so it opens noticeably faster.

### Traefik

```yaml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.dbackup.rule=Host(`backup.example.com`)"
  - "traefik.http.routers.dbackup.entrypoints=websecure"
  - "traefik.http.routers.dbackup.tls.certresolver=letsencrypt"
  - "traefik.http.services.dbackup.loadbalancer.server.port=3000"
```

## Local Development

For contributing or local development:

```bash
# Clone repository
git clone https://github.com/Skyfay/DBackup.git
cd DBackup

# Work from dev, which holds everything finished since the last release
git checkout dev

# Install dependencies
pnpm install

# Setup environment
cp .env.example .env
# Edit .env with your configuration

# Start development server, which applies the database migrations first
pnpm dev
```

Pull requests go into `dev`, never into `main`. See the [Developer Guide](/developer-guide/#branches-and-pull-requests).

Open [http://localhost:3000](http://localhost:3000).

## Updating

### Backup Before Updating

Back up the database before every update. Stop the container first, so nothing writes while you copy, then copy the whole `db` folder, which holds `dbackup.db` together with its `-wal` and `-shm` files:

```bash
docker compose stop dbackup
cp -a ./data/db ./data/db-backup-$(date +%Y%m%d)
```

### Docker Compose

```bash
# Pull the latest image
docker compose pull

# Start the container with the new image
docker compose up -d
```

The first start of a new version runs its database migrations, which can take a while on an instance with a long history. Leave the container running until its log (`docker compose logs -f dbackup`) shows `All migrations have been successfully applied`. A container stopped halfway leaves a migration marked as failed, and the next start stops with an error.

A start that is about to apply a migration first keeps a copy of the database beside it in `/data/db`, the three newest stay. To go back to the version you ran before, put that copy in place before you start the older image, see [Going Back](/user-guide/updating-to-5#going-back).

### Beta Versions

Before a larger release, a beta like `skyfay/dbackup:v4.1.0-beta.1` lets you try it early. The tag `skyfay/dbackup:beta` always points to the newest beta, and the [release notes on GitHub](https://github.com/Skyfay/DBackup/releases) list what it brings. `latest` never points to a beta.

- Try a beta on a copy of your instance, or back up the `db` folder first as above. An older version cannot run on a database a beta migrated, so going back means starting it on that backup or on the copy the first start of the beta kept.
- An instance on a beta tells you about the newer betas and about the release once it is out. An instance on a release never offers a beta.
- When the release is out, switch the image from `beta` back to `latest`. The release takes over the database of the beta as it is.

## Troubleshooting

### Container Won't Start

Check logs:
```bash
docker logs dbackup
```

### Database Locked

If you see "database is locked" errors, ensure only one instance is running:
```bash
docker-compose down
docker-compose up -d
```

### Permission Issues

If volume files are owned by a different user, set `PUID`/`PGID` to match your host user:
```bash
# Find your host user's UID/GID
id
# uid=1000(user) gid=1000(user)

# Set in docker-compose.yml
environment:
  - PUID=1000
  - PGID=1000
```
