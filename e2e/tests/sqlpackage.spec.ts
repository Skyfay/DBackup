/**
 * The sqlpackage of the image against SQL Server 2022, with the arguments of the Azure SQL
 * adapter. The adapter itself only takes Azure SQL Database, which the lab cannot run, and the
 * image ships sqlpackage without the files nobody needs. One that is missed shows here: the build
 * only starts the program, an export and an import load the rest of it.
 */

import { expect, test } from "@playwright/test";
import { MSSQL } from "../../lab/src/engines/mssql";
import { dropIn, fingerprintIn } from "../../lab/src/fingerprints";
import { unique } from "../support/app";
import { inApp, skipWhenUnavailable } from "../support/backups";
import { lab } from "../support/environment";

const SERVICE = "mssql-2022";

/** The certificate of the lab server is self-signed, unlike that of Azure. */
const connection = (database: string) =>
    `Server="tcp:${SERVICE},${MSSQL.innerPort}";Initial Catalog="${database}";User ID="${MSSQL.login!.username}";Password="${MSSQL.login!.password}";Encrypt="True";TrustServerCertificate="True";`;

/**
 * What an import may change: SQL Server gives a constraint without a name of its own a new one,
 * like PK__orders__3213E83F65C9D506, and blank lines at the end of a module go.
 */
const comparable = (fingerprint: string, database: string) =>
    fingerprint.split(database).join("shop").replace(/__[0-9A-F]{8}(?:[0-9A-F]{8})?$/gm, "__generated").replace(/\n\s*\n/g, "\n").trim();

/** Runs sqlpackage as the user of the app. An export or import takes half a minute, more on a busy runner. */
const sqlpackage = (...args: string[]) => inApp(`gosu 1001:1001 sqlpackage ${args.map((arg) => `'${arg}'`).join(" ")}`, undefined, 120_000);

test("[mssql] the sqlpackage of the image exports a database and imports it with the same content", async () => {
    skipWhenUnavailable(SERVICE);
    const name = unique();
    const original = MSSQL.database!;
    const copy = original.restoreAs(name);
    const folder = `/data/e2e/${name}`;
    await inApp(`mkdir -p ${folder} && chown -R --reference=/data /data/e2e`);
    try {
        await sqlpackage("/Action:Export", `/TargetFile:${folder}/shop.bacpac`, "/OverwriteFiles:True", `/SourceConnectionString:${connection(original.name)}`);
        await sqlpackage("/Action:Import", `/SourceFile:${folder}/shop.bacpac`, `/TargetConnectionString:${connection(copy.name)}`);
        const before = await fingerprintIn(lab, "mssql", SERVICE, original.location);
        const after = await fingerprintIn(lab, "mssql", SERVICE, copy.location);
        expect(comparable(after, copy.location)).toBe(comparable(before, original.location));
    } finally {
        if (!process.env.E2E_KEEP) await dropIn(lab, "mssql", SERVICE, copy.location);
    }
});
