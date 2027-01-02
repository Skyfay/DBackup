#!/usr/bin/env node
/**
 * The last step of the Docker build: starts every program DBackup calls, migrates a database and
 * queries it with the Prisma client of the image, without network. The image holds only what is
 * needed, so a program or a library that is missing ends the build here and not a backup later.
 *
 * PROGRAMS is the list of what the image has to have. A unit test compares it with the programs
 * the code calls, see tests/unit/lint-guards/image-contents.test.ts.
 *
 * Plain Node without dependencies, mounted into the build and not part of the image.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

/** How each program is started and what it has to answer. `exits` is the exit code, 0 when left out. */
const PROGRAMS = {
    "pg_dump": { args: ["--version"], answers: /PostgreSQL\) 19\./ },
    "pg_restore": { args: ["--version"], answers: /PostgreSQL\) 19\./ },
    "psql": { args: ["--version"], answers: /PostgreSQL\) 19\./ },
    "mariadb": { args: ["--version"], answers: /MariaDB/ },
    "mariadb-admin": { args: ["--version"], answers: /MariaDB/ },
    "mariadb-dump": { args: ["--version"], answers: /MariaDB/ },
    "mongodump": { args: ["--version"], answers: /mongodump version/ },
    "mongorestore": { args: ["--version"], answers: /mongorestore version/ },
    "redis-cli": { args: ["--version"], answers: /redis-cli \d/ },
    "sqlite3": { args: [":memory:", "SELECT 'sqlite ' || sqlite_version()"], answers: /sqlite 3\./ },
    "gbak": { args: ["-z"], answers: /gbak version \S*V5\./, exits: 1 },
    "isql": { args: ["-z"], answers: /ISQL Version: \S*V5\./ },
    "sqlpackage": { args: ["/version"], answers: /^\d+\.\d+/ },
    "smbclient": { args: ["--version"], answers: /Version 4/ },
    "rpcclient": { args: ["--version"], answers: /Version 4/ },
    "rsync": { args: ["--version"], answers: /rsync +version 3/ },
    "ssh": { args: ["-V"], answers: /OpenSSH/ },
    "sshpass": { args: ["-V"], answers: /sshpass/ },
    "openssl": { args: ["version"], answers: /OpenSSL 3/ },
    "curl": { args: ["--version"], answers: /curl \d/ },
    "gosu": { args: ["--version"], answers: /\d/ },
};

function start(command, args, env = {}) {
    const result = spawnSync(command, args, { input: "", encoding: "utf8", timeout: 120_000, env: { ...process.env, ...env } });
    return { code: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? result.error.message : ""}`.trim() };
}

/** What is wrong with the programs, one line each. */
function programProblems(programs = PROGRAMS) {
    return Object.entries(programs).flatMap(([name, { args, answers, exits = 0 }]) => {
        const { code, output } = start(name, args);
        return code === exits && answers.test(output) ? [] : [`${name} ${args.join(" ")} ended with ${code}: ${output.slice(0, 500)}`];
    });
}

function expect(what, holds) {
    if (!holds) throw new Error(`The Prisma client of the image failed: ${what}`);
}

/** Every migration on an empty database, then the kinds of queries the app makes with the client. */
async function checkPrisma(modules) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "check-image-"));
    const env = { DATABASE_URL: `file:${path.join(dir, "check.db")}` };
    const migrated = start("prisma", ["migrate", "deploy"], env);
    if (migrated.code !== 0) throw new Error(`prisma migrate deploy ended with ${migrated.code}: ${migrated.output}`);

    Object.assign(process.env, env);
    const { Prisma, PrismaClient } = require(path.join(modules, "@prisma", "client"));
    const client = new PrismaClient({ errorFormat: "minimal" });
    try {
        const data = { key: "check-image", value: "1" };
        const made = await client.systemSetting.create({ data });
        expect("a date", made.updatedAt instanceof Date);
        const known = await client.systemSetting.create({ data }).catch((error) => error);
        expect("an error with its code", known instanceof Prisma.PrismaClientKnownRequestError && known.code === "P2002");
        const invalid = await client.systemSetting.create({ data: { nothing: 1 } }).catch((error) => error);
        expect("a refused query", invalid instanceof Prisma.PrismaClientValidationError);

        const extended = client.$extends(Prisma.defineExtension({
            query: { $allModels: { findMany: ({ args, query }) => query({ ...args, where: { ...args.where, key: data.key } }) } },
        }));
        expect("an extension", (await extended.systemSetting.findMany()).length === 1);
        const logo = { create: { mimeType: "image/png", size: 2, data: Buffer.from([1, 2]) } };
        const tenant = await client.tenant.create({ data: { name: data.key, logo }, include: { logo: true } });
        expect("a relation with bytes", tenant.logo.data.length === 2);

        const raw = await client.$queryRaw`SELECT value FROM SystemSetting WHERE key IN (${Prisma.join([data.key])}) ${Prisma.empty}`;
        expect("a raw query", raw.length === 1 && raw[0].value === "1");
        const changed = await client.$transaction(async (tx) => {
            await tx.$executeRaw(Prisma.sql`UPDATE SystemSetting SET value = ${"2"} WHERE key = ${data.key}`);
            return tx.systemSetting.findUnique({ where: { key: data.key } });
        });
        expect("a transaction", changed.value === "2");
        expect("the models", Prisma.dmmf.datamodel.models.length > 0);
    } finally {
        await client.$disconnect();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

async function main() {
    const problems = programProblems();
    if (problems.length > 0) throw new Error(`The image lacks what DBackup calls:\n${problems.join("\n")}`);
    await checkPrisma("/app/node_modules");
    process.stdout.write(`${Object.keys(PROGRAMS).length} programs start, the migrations and the Prisma client work\n`);
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`${error.message}\n`);
        process.exit(1);
    });
}

module.exports = { PROGRAMS, programProblems };
