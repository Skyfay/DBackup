import { z } from "zod";
import { safePath, safePathRegex, safeBinaryPath, sshFields, verifyHostKeyField } from "./shared";
import { PASSWORD_LINE_BREAK, fitsOptionFile } from "../database/mysql/option-file";
import { firebirdHostProblem } from "../database/firebird/host";
import { hasControlCharacter } from "../command-values";

/** A password the MySQL and MariaDB tools read from their option file, see `option-file.ts`. */
const optionFilePassword = () => z.string().refine(fitsOptionFile, PASSWORD_LINE_BREAK).optional();

export const MySQLSchema = z.object({
    host: z.string().default("localhost"),
    port: z.coerce.number().default(3306),
    user: z.string().min(1, "User is required"),
    password: optionFilePassword(),
    database: z.union([z.string(), z.array(z.string())]).default(""),
    options: z.string().optional().describe("Additional mysqldump options"),
    // What the dump holds besides tables, views and triggers. A source saved before these existed
    // lacks them, which counts as on, see `dump-content.ts`.
    singleTransaction: z.boolean().default(true).describe("Read each database from one consistent snapshot instead of locking its tables"),
    routines: z.boolean().default(true).describe("Include stored procedures and functions"),
    events: z.boolean().default(true).describe("Include scheduled events"),
    disableSsl: z.boolean().default(false).describe("Disable SSL (Use for self-signed development DBs)"),
    ...sshFields,
});

export const MariaDBSchema = z.object({
    host: z.string().default("localhost"),
    port: z.coerce.number().default(3306),
    user: z.string().min(1, "User is required"),
    password: optionFilePassword(),
    database: z.union([z.string(), z.array(z.string())]).default(""),
    options: z.string().optional().describe("Additional mariadb-dump options"),
    // What the dump holds besides tables, views and triggers. A source saved before these existed
    // lacks them, which counts as on, see `dump-content.ts`.
    singleTransaction: z.boolean().default(true).describe("Read each database from one consistent snapshot instead of locking its tables"),
    routines: z.boolean().default(true).describe("Include stored procedures and functions"),
    events: z.boolean().default(true).describe("Include scheduled events"),
    disableSsl: z.boolean().default(false).describe("Disable SSL (Use for self-signed development DBs)"),
    ...sshFields,
});

export const PostgresSchema = z.object({
    host: z.string().default("localhost"),
    port: z.coerce.number().default(5432),
    user: z.string().min(1, "User is required"),
    password: z.string().optional(),
    database: z.union([z.string(), z.array(z.string())]).default(""),
    options: z.string().optional().describe("Additional pg_dump options"),
    ...sshFields,
});

export const MongoDBSchema = z.object({
    // DEPRECATED: inline connection URI. No longer offered in the UI because it
    // embeds credentials directly in the adapter config. New sources build the
    // URI from host/port + a USERNAME_PASSWORD credential profile. Still honored
    // at runtime for existing sources (see buildConnectionUri) until reconfigured.
    uri: z.string().optional().describe("DEPRECATED — use host/port + a credential profile instead"),
    host: z.string().default("localhost"),
    port: z.coerce.number().default(27017),
    user: z.string().optional(),
    password: z.string().optional(),
    authenticationDatabase: z.string().default("admin").optional(),
    database: z.union([z.string(), z.array(z.string())]).default(""),
    options: z.string().optional().describe("Additional mongodump options"),
    ...sshFields,
});

export const SQLiteSchema = z.object({
    mode: z.enum(["local", "ssh"]).describe("Connection Mode"),

    // Common
    // The files of the connection, each under the name jobs, backups and restores show. A connection
    // of an earlier version holds a single `path` instead, see `sqlite/databases.ts`, which also
    // says what this schema cannot, like a name used twice.
    databases: z.array(z.object({
        name: z.string().trim().min(1, "Name is required").max(200, "The name is too long").refine((name) => !hasControlCharacter(name), "The name cannot hold a control character"),
        path: safePath("Database path"),
    })).optional().describe("Database files"),
    path: safePath("Database path").optional().describe("Absolute path to .sqlite file"),
    sqliteBinaryPath: safeBinaryPath.default("sqlite3").optional().describe("Path to sqlite3 binary (default: sqlite3)"),

    // SSH Specific
    host: z.string().optional().describe("SSH Host (Required for SSH mode)"),
    port: z.coerce.number().default(22).optional(),
    username: z.string().optional().describe("SSH Username"),
    authType: z.enum(["password", "privateKey", "agent"]).default("password").optional().describe("Authentication Method"),
    password: z.string().optional().describe("SSH Password"),
    privateKey: z.string().optional().describe("SSH Private Key"),
    passphrase: z.string().optional().describe("SSH Key Passphrase"),
    verifyHostKey: verifyHostKeyField,
});

export const MSSQLSchema = z.object({
    host: z.string().default("localhost"),
    port: z.coerce.number().default(1433),
    user: z.string().min(1, "User is required"),
    password: z.string().optional(),
    database: z.union([z.string(), z.array(z.string())]).default(""),
    encrypt: z.boolean().default(true).describe("Encrypt connection (required for Azure SQL)"),
    trustServerCertificate: z.boolean().default(false).describe("Trust self-signed certificates (for development)"),
    backupPath: z.string().regex(safePathRegex, "Backup path contains invalid characters").default("/var/opt/mssql/backup").describe("Server-side path where SQL Server writes .bak files"),
    fileTransferMode: z.enum(["local", "ssh"]).default("local").describe("How to access .bak files from the SQL Server"),
    localBackupPath: z.string().default("/tmp").optional().describe("Host-side path (Docker volume mount or shared filesystem)"),
    ...sshFields,
    requestTimeout: z.coerce.number().default(300000).describe("Request timeout in ms (default: 5 minutes, increase for large databases)"),
    options: z.string().optional().describe("Additional backup options"),
});

/**
 * Azure SQL Database.
 *
 * Deliberately narrower than MSSQLSchema, and every omission is load bearing:
 *
 * - No `...sshFields`. The service is a public PaaS endpoint, and the one case an
 *   SSH tunnel would address, a private endpoint, is not solved by running
 *   SqlPackage on a jump host that does not have it installed. Leaving
 *   `connectionMode` out is also what keeps the form on its plain two-tab layout.
 * - No `encrypt` or `trustServerCertificate`. Azure presents a real certificate on
 *   every connection, so both are pinned in `pool.ts` rather than offered. Trusting
 *   an unverified certificate against *.database.windows.net is always either a
 *   mistake or an interception.
 * - No `backupPath` or `fileTransferMode`. Nothing is ever written server side.
 */
export const AzureSQLSchema = z.object({
    host: z.string().min(1, "Server name is required").describe("Logical server, e.g. myserver.database.windows.net"),
    port: z.coerce.number().default(1433),
    user: z.string().min(1, "User is required"),
    password: z.string().optional(),
    database: z.union([z.string(), z.array(z.string())]).default(""),
    requestTimeout: z.coerce.number().default(300000).describe("Timeout in ms for catalog queries. The export itself is never timed out."),
});

/** Where a restore puts a D1 database it creates, see `cloudflare-d1/restore.ts`. */
export const D1_NEW_DATABASE_LOCATIONS = ["auto", "eu", "fedramp", "weur", "eeur", "wnam", "enam", "apac", "oc"] as const;

export const CloudflareD1Schema = z.object({
    accountId: z.string().trim().regex(/^[0-9a-fA-F]{32}$/, "The account ID is the 32 hex characters shown in the Cloudflare dashboard").describe("Account ID of the Cloudflare account that holds the D1 databases"),
    token: z.string().optional().describe("API token with the permission D1 Edit"),
    database: z.union([z.string(), z.array(z.string())]).default(""),
    checkValues: z.boolean().default(true).describe("Warn before each backup about integers beyond 2^53 and values too long to import back into D1. Reads every table once more"),
    newDatabaseLocation: z.enum(D1_NEW_DATABASE_LOCATIONS).default("auto").describe("Where a restore under a new name creates the database"),
});

export const FirebirdSchema = z.object({
    // The host goes in front of `:path` in the connection string of gbak and isql, see `firebird/host.ts`.
    host: z.string().superRefine((value, ctx) => {
        const problem = firebirdHostProblem(value);
        if (problem) ctx.addIssue({ code: "custom", message: problem });
    }).default("localhost"),
    port: z.coerce.number().default(3050),
    user: z.string().min(1, "User is required").default("SYSDBA"),
    password: z.string().optional(),
    // Admin-defined alias registry (Firebird has no "list databases" server command).
    databases: z.array(z.object({
        name: z.string().min(1, "Alias name is required"),
        path: safePath("Database path"),
    })).min(1, "At least one database alias is required"),
    // Job-selected alias name(s), mirrors the `database` field of every other adapter.
    database: z.union([z.string(), z.array(z.string())]).default(""),
    firebirdBinaryPath: safeBinaryPath.default("gbak").optional().describe("Path to gbak binary (default: gbak)"),
    options: z.string().optional().describe("Additional gbak options"),
    ...sshFields,
});

export const RedisSchema = z.object({
    mode: z.enum(["standalone", "sentinel"]).default("standalone").describe("Connection mode"),
    host: z.string().default("localhost"),
    port: z.coerce.number().default(6379),
    username: z.string().optional().describe("Username (Redis 6+ ACL, leave empty for default)"),
    password: z.string().optional(),
    database: z.coerce.number().min(0).max(15).default(0).describe("Database index (0-15)"),
    tls: z.boolean().default(false).describe("Enable TLS/SSL connection"),
    sentinelMasterName: z.string().optional().describe("Master name for Sentinel mode"),
    sentinelNodes: z.string().optional().describe("Comma-separated sentinel nodes (host:port,host:port)"),
    options: z.string().optional().describe("Additional redis-cli options"),
    ...sshFields,
});

// Inferred TypeScript Types
export type MySQLConfig = z.infer<typeof MySQLSchema>;
export type MariaDBConfig = z.infer<typeof MariaDBSchema>;
export type PostgresConfig = z.infer<typeof PostgresSchema>;
export type MongoDBConfig = z.infer<typeof MongoDBSchema>;
export type SQLiteConfig = z.infer<typeof SQLiteSchema>;
export type MSSQLConfig = z.infer<typeof MSSQLSchema>;
export type AzureSQLConfig = z.infer<typeof AzureSQLSchema>;
export type RedisConfig = z.infer<typeof RedisSchema>;
export type FirebirdConfig = z.infer<typeof FirebirdSchema>;
export type CloudflareD1Config = z.infer<typeof CloudflareD1Schema>;

export type DatabaseConfig = MySQLConfig | MariaDBConfig | PostgresConfig | MongoDBConfig | SQLiteConfig | MSSQLConfig | AzureSQLConfig | RedisConfig | FirebirdConfig | CloudflareD1Config;

// Generic type alias for dialect base class (accepts any database config)
export type AnyDatabaseConfig = DatabaseConfig;
