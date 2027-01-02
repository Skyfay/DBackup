# The image holds what DBackup runs and nothing else. Every tool is fetched in a stage of its own,
# which puts the files it keeps under /out, and the image copies /out. The last step starts every
# program DBackup calls, so a new one goes into PROGRAMS in scripts/check-image.js and in here.
#
# Each stage sets the times of its files to 0, and --link keeps its layer apart from those below it.
# A build that changes nothing in a stage then makes the same layer again, so an update downloads
# only what changed.

# SqlPackage, for the Azure SQL Database adapter, with the .NET runtime it needs and not the SDK.
#
# The tool is published as portable IL under tools/<tfm>/any, so this produces the correct
# architecture automatically: buildx runs this stage once per target platform.
# Verified on linux/arm64 as well as linux/amd64 - Microsoft's standalone zip is
# x64-only, which is why the dotnet tool is used instead of the download.
# Pinned, so a release build installs the version that was tested. Bump it by hand.
#
# Left out are the libraries for Windows, the translations and the documentation of the libraries.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS sqlpackage
ARG SQLPACKAGE_VERSION=170.5.96
RUN dotnet tool install --tool-path /tmp/sqlpkg microsoft.sqlpackage --version "${SQLPACKAGE_VERSION}" && \
    PAYLOAD="$(find /tmp/sqlpkg/.store -type d -path '*/tools/net10.0/any' | head -1)" && \
    test -n "$PAYLOAD" && \
    mkdir -p /out/opt/sqlpackage /out/usr/share/dotnet/shared && \
    cp -a "$PAYLOAD"/. /out/opt/sqlpackage/ && \
    cd /out/opt/sqlpackage && rm -rf runtimes/win* *.xml && \
    find . -mindepth 2 -name '*.resources.dll' -delete && find . -type d -empty -delete && \
    cp -a /usr/share/dotnet/dotnet /usr/share/dotnet/host /out/usr/share/dotnet/ && \
    cp -a /usr/share/dotnet/shared/Microsoft.NETCore.App /out/usr/share/dotnet/shared/ && \
    find /out -exec touch -h -d @0 {} +

# Node.js 24 alone. npm, pnpm and yarn are only in the build stage.
FROM node:24-slim AS node
RUN mkdir -p /out/usr/local/bin && cp /usr/local/bin/node /out/usr/local/bin/ && \
    find /out -exec touch -h -d @0 {} +

# What the downloads below need. Every download retries, a mirror drops a stream now and then.
FROM debian:bookworm-slim AS fetch
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# The PostgreSQL repository (PGDG). apt reads the key as it is, so the image needs no gnupg.
FROM fetch AS pgdg
RUN mkdir -p /out/etc/apt/sources.list.d /out/usr/share/keyrings && \
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /out/usr/share/keyrings/pgdg.asc && \
    echo "deb [signed-by=/usr/share/keyrings/pgdg.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /out/etc/apt/sources.list.d/pgdg.list && \
    find /out -exec touch -h -d @0 {} +

# mongodump and mongorestore, without the other tools of the package.
# Direct CDN download, since the APT repo has no arm64 builds for Debian 12. MongoDB ships debian12
# packages for x86_64 only, arm64 uses the ubuntu2204 build (compatible on Debian bookworm).
FROM fetch AS mongodb
ARG TARGETARCH
RUN case "${TARGETARCH:-amd64}" in \
        amd64) MONGO_DEB="mongodb-database-tools-debian12-x86_64-100.16.1.deb" ;; \
        arm64) MONGO_DEB="mongodb-database-tools-ubuntu2204-arm64-100.16.1.deb" ;; \
        *) echo "Unsupported architecture: ${TARGETARCH}"; exit 1 ;; \
    esac && \
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 "https://fastdl.mongodb.org/tools/db/${MONGO_DEB}" -o /tmp/mongo-tools.deb && \
    dpkg -x /tmp/mongo-tools.deb /tmp/mongo-tools && \
    mkdir -p /out/usr/bin && \
    cp /tmp/mongo-tools/usr/bin/mongodump /tmp/mongo-tools/usr/bin/mongorestore /out/usr/bin/ && \
    find /out -exec touch -h -d @0 {} +

# Firebird 5.x client tools (gbak, isql) for the Firebird adapter.
# Debian 12's apt repos only carry a 3.0 client, not 5.x, and the 5.x gbak/isql
# can talk to 3.x/4.x servers over the wire protocol - so download the official
# Firebird release tarball and extract just the client binaries + shared library.
#
# Verified against the actual GitHub release assets (2026-07-04):
# - Release tag (v${FIREBIRD_RELEASE_TAG}) and asset filename version
#   (${FIREBIRD_ASSET_VERSION}) differ - assets embed a build number, e.g.
#   "Firebird-5.0.3.1683-0-linux-x64.tar.gz" for tag "v5.0.3". Bump both when
#   upgrading.
# - The top-level tarball only contains an install.sh + a nested
#   buildroot.tar.gz - the actual bin/lib payload lives at
#   buildroot.tar.gz:./opt/firebird/{bin,lib}, not at the tarball root.
# - gbak/isql depend on libtommath.so.1 and gbak also needs libz.so.1, neither
#   of which ship inside buildroot.tar.gz - the base stage installs them.
#   libicuuc/libicui18n are dlopen'd at runtime for extended collations only
#   (soft dependency), backup/restore doesn't need them.
FROM fetch AS firebird
ARG TARGETARCH
ARG FIREBIRD_RELEASE_TAG=5.0.3
ARG FIREBIRD_ASSET_VERSION=5.0.3.1683-0
RUN case "${TARGETARCH:-amd64}" in \
        amd64) FB_ARCH="x64" ;; \
        arm64) FB_ARCH="arm64" ;; \
        *) echo "Unsupported architecture: ${TARGETARCH}"; exit 1 ;; \
    esac && \
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 "https://github.com/FirebirdSQL/firebird/releases/download/v${FIREBIRD_RELEASE_TAG}/Firebird-${FIREBIRD_ASSET_VERSION}-linux-${FB_ARCH}.tar.gz" -o /tmp/firebird.tar.gz && \
    mkdir -p /tmp/firebird /out/opt/firebird/bin && \
    tar -xzf /tmp/firebird.tar.gz -C /tmp/firebird --strip-components=1 && \
    tar -xzf /tmp/firebird/buildroot.tar.gz -C /tmp/firebird && \
    cp /tmp/firebird/opt/firebird/bin/gbak /tmp/firebird/opt/firebird/bin/isql /out/opt/firebird/bin/ && \
    cp -a /tmp/firebird/opt/firebird/lib /tmp/firebird/opt/firebird/firebird.msg /out/opt/firebird/ && \
    find /out -exec touch -h -d @0 {} +

# The dump tools of MariaDB and PostgreSQL, out of their packages.
#
# Installed, both packages bring Perl and a row of tools DBackup never calls. The libraries the
# tools need and the client of MariaDB (mariadb, mysql) are installed in the base stage.
# mariadb-client (Debian 12)       -> mariadb-dump, mariadb-admin and their mysql names
# postgresql-client-19 (PGDG)      -> pg_dump, pg_restore, psql (backward compatible with PG 12-19)
#
# dpkg does not know about files copied like this, so a scanner would miss the vulnerabilities of
# both packages. Their package data goes into status.d, where Trivy and others look for it.
FROM fetch AS sql-clients
COPY --from=pgdg /out/ /
RUN apt-get update && mkdir /tmp/debs && cd /tmp/debs && \
    apt-get download mariadb-client postgresql-client-19 && \
    mkdir -p /out/var/lib/dpkg/status.d && \
    for deb in *.deb; do \
        dpkg -x "$deb" /tmp/files && \
        dpkg-deb -f "$deb" > "/out/var/lib/dpkg/status.d/$(dpkg-deb -f "$deb" Package)" || exit 1; \
    done && \
    mkdir -p /out/usr/bin /out/usr/lib/postgresql/19/bin /out/etc/mysql && \
    cd /tmp/files/usr/bin && cp -a mariadb-dump mariadb-admin mysqldump mysqladmin /out/usr/bin/ && \
    cp -a /tmp/files/etc/mysql/mariadb.conf.d /out/etc/mysql/ && \
    cd /tmp/files/usr/lib/postgresql/19/bin && cp -a pg_dump pg_restore psql /out/usr/lib/postgresql/19/bin/ && \
    find /out -exec touch -h -d @0 {} +

# Where the app is built. openssl has to be here, Prisma picks its engines by the version it finds
# and takes those for OpenSSL 1.1 without one, which do not start in the image.
FROM node:24-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl && \
    rm -rf /var/lib/apt/lists/* && \
    corepack enable && corepack prepare pnpm@10.29.3 --activate

# 1. Install Dependencies
FROM build AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# The Prisma CLI for the migrations at start, copied with the packages it needs out of the
# frozen install above, so every one of them stays on the version and hash of pnpm-lock.yaml,
# and without the parts for other databases.
FROM deps AS prisma-cli
COPY scripts/copy-prisma-cli.js scripts/trim-prisma.js ./scripts/
RUN node scripts/copy-prisma-cli.js node_modules /out/opt/prisma-cli && \
    node scripts/trim-prisma.js cli /out/opt/prisma-cli && \
    find /out -exec touch -h -d @0 {} +

# 2. Builder Phase
FROM build AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Generate the Prisma client, build the pages and the server, and compile the custom server in front
# of it. The bundle of the server holds every package but the generated client, which finds its
# engine beside itself and is copied out with it.
RUN pnpm prisma generate && pnpm run build && npx tsc -p tsconfig.server.json

# The client shares its engine with the CLI, as a link, since both have the same file of 20 MB.
RUN --mount=type=bind,from=prisma-cli,source=/out/opt/prisma-cli,target=/mnt/prisma-cli \
    node scripts/copy-prisma-cli.js node_modules /opt/prisma-client @prisma/client && \
    node scripts/trim-prisma.js client /opt/prisma-client /mnt/prisma-cli /opt/prisma-cli && \
    find /opt/prisma-client -exec touch -h -d @0 {} +

# Base Image: Debian Slim (bookworm) with the tools
# mariadb-client-core              -> mariadb, mysql (libmariadb3 3.3.x supports caching_sha2_password natively)
# mariadb-common, libmariadb3      -> what mariadb-dump and mariadb-admin need
# libpq5, libreadline8             -> what pg_dump, pg_restore and psql need
# redis-tools                      -> redis-cli (for Redis backups)
# smbclient                        -> SMB/CIFS storage, and rpcclient for shadow copies
# sqlite3                          -> SQLite backups
# gosu                             -> privilege dropping (replaces Alpine su-exec)
# libtommath1, zlib1g              -> what gbak and isql need
# libicu72                         -> a hard dependency of sqlpackage: without it .NET aborts at startup with a
#                                     globalization error that says nothing about the missing package
#
# The certificates come first, apt reads PGDG over HTTPS. A repository it cannot read has to end the
# build: with the libpq5 of Debian instead of the one of PGDG, the PostgreSQL 19 tools do not start.
FROM debian:bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && \
    rm -rf /var/lib/apt/lists/*
COPY --from=pgdg /out/ /
RUN apt-get update --error-on=any -o Acquire::Retries=5 && apt-get install -y --no-install-recommends \
    mariadb-client-core \
    mariadb-common \
    libmariadb3 \
    libpq5 \
    libreadline8 \
    redis-tools \
    smbclient \
    rsync \
    sshpass \
    openssh-client \
    openssl \
    curl \
    sqlite3 \
    gosu \
    libtommath1 \
    zlib1g \
    libicu72 && \
    rm -rf /var/lib/apt/lists/*

# The programs outside the folders of PATH. sqlpackage gets a wrapper, since the adapter resolves
# it with host.which("sqlpackage") and the tool is a library .NET runs.
RUN echo "/opt/firebird/lib" > /etc/ld.so.conf.d/firebird.conf && \
    for tool in gbak isql; do ln -s "/opt/firebird/bin/$tool" "/usr/local/bin/$tool"; done && \
    for tool in pg_dump pg_restore psql; do ln -s "/usr/lib/postgresql/19/bin/$tool" "/usr/local/bin/$tool"; done && \
    printf '#!/bin/sh\nexec /usr/share/dotnet/dotnet /opt/sqlpackage/sqlpackage.dll "$@"\n' > /usr/local/bin/sqlpackage && \
    chmod 755 /usr/local/bin/sqlpackage

COPY --from=node --link /out/ /
COPY --from=sqlpackage --link /out/ /
COPY --from=mongodb --link /out/ /
COPY --from=sql-clients --link /out/ /
COPY --from=firebird --link /out/ /
RUN ldconfig

# 3. Runner Phase (The actual image)
FROM base AS runner
WORKDIR /app

# The Recovery Kit reads this off disk when a user downloads one, so it has to be in the
# image. A missing file is not a build error - the kit is generated with a placeholder
# apologising for its absence, which nobody discovers until they need it. Guarded by
# tests/unit/lint-guards/recovery-kit-shipped.test.ts.
COPY --from=builder --link --chown=1001:1001 /app/scripts/dbackup-recover.js ./scripts/dbackup-recover.js

# Swaps in a configuration restore before the migrations run, called by docker-entrypoint.sh.
COPY --from=builder --link --chown=1001:1001 /app/scripts/apply-pending-restore.js ./scripts/apply-pending-restore.js
# Keeps a copy of the database before the migrations change it, called by docker-entrypoint.sh.
COPY --from=builder --link --chown=1001:1001 /app/scripts/backup-before-migrate.js ./scripts/backup-before-migrate.js
# Refuses a missing or bad ENCRYPTION_KEY before the migrations run, called by docker-entrypoint.sh.
# The entrypoint runs it as root, so it is owned by root and lives outside /app, which the runtime user owns.
COPY --from=builder --link /app/scripts/check-encryption-key.sh /usr/local/lib/dbackup/check-encryption-key.sh

ENV NODE_ENV=production

# Default environment variables (can be overridden at runtime)
ENV DATABASE_URL="file:/data/db/dbackup.db"
ENV TZ="UTC"
ENV LOG_LEVEL="info"
ENV PUID=1001
ENV PGID=1001

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs --no-create-home dbackup

# Copy built files (--link for better layer caching)
# The pages with the files of public/, and the one package the server loads beside its bundle
COPY --from=builder --link --chown=1001:1001 /app/dist/client ./dist/client
COPY --from=builder --link --chown=1001:1001 /opt/prisma-client/node_modules ./node_modules
COPY --from=builder --link --chown=1001:1001 /app/prisma ./prisma

# Create runtime data directory + the Prisma CLI for migrations
# The CLI comes from the prisma-cli stage and stays owned by root, the runtime user only runs it.
COPY --from=prisma-cli --link /out/ /
RUN mkdir -p /data/db /data/certs && \
    chown -R 1001:1001 /data && \
    printf '#!/bin/sh\nexec /usr/local/bin/node /opt/prisma-cli/node_modules/prisma/build/index.js "$@"\n' > /usr/local/bin/prisma && \
    chmod 755 /usr/local/bin/prisma

# Starts every program DBackup calls, runs the migrations and queries the database they made.
# Without network, like the first start on a host without internet. Prisma fetches a missing engine
# from binaries.prisma.sh, so with network here it would only fail there, on every new container.
RUN --network=none \
    --mount=type=bind,source=scripts/check-image.js,target=/mnt/check-image.js \
    --mount=type=tmpfs,target=/tmp \
    gosu 1001:1001 node /mnt/check-image.js

# The compiled custom server, which listens over HTTPS
COPY --from=builder --link --chown=1001:1001 /app/custom-server.js ./custom-server.js
# The server every request reaches first, bundled by scripts/build-server.mjs
COPY --from=builder --link --chown=1001:1001 /app/server/app.mjs ./server/app.mjs
COPY --from=builder --link --chown=1001:1001 /app/server/address-step.js ./server/address-step.js
COPY --from=builder --link --chown=1001:1001 /app/server/client-address.js ./server/client-address.js
COPY --from=builder --link --chown=1001:1001 /app/server/stop-on-signal.js ./server/stop-on-signal.js

# Copy entrypoint script
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Health check: verify app + database are reachable
# Uses --insecure for self-signed certs; falls back to http if DISABLE_HTTPS=true
# PORT env var is respected - 3000 if it is not set or no port, like in custom-server.ts
# It runs as root, so curl is called by its full path and never looked up on PATH
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD { [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ]; } 2>/dev/null || PORT=3000; /usr/bin/curl -fk "https://localhost:$PORT/api/health" 2>/dev/null || /usr/bin/curl -f "http://localhost:$PORT/api/health" || exit 1

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV DISABLE_HTTPS="false"
ENV DATA_DIR="/data"

ENTRYPOINT ["docker-entrypoint.sh"]
