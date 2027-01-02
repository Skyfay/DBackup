import { z } from "zod";
import { logger } from "@/lib/logging/logger";
import { processState } from "@/lib/core/process-state";
import { authUrlWarning } from "@/lib/auth/secure-cookies";

const log = logger.child({ module: "EnvValidation" });

/**
 * Schema for required and optional environment variables.
 * Validates at application startup to catch misconfigurations early.
 */
const envSchema = z.object({
    // Required
    BETTER_AUTH_SECRET: z
        .string({ error: "BETTER_AUTH_SECRET is required. Generate with: openssl rand -base64 32" })
        .min(16, "BETTER_AUTH_SECRET must be at least 16 characters"),

    // Hex only, since a key with any other character opens no cipher and fails at the first secret.
    ENCRYPTION_KEY: z
        .string({ error: "ENCRYPTION_KEY is required. Generate with: openssl rand -hex 32" })
        .length(64, "ENCRYPTION_KEY must be a 64-character hex string (32 bytes)")
        .regex(/^[0-9a-fA-F]*$/, "ENCRYPTION_KEY must hold hex characters only (0-9, a-f). Generate with: openssl rand -hex 32"),

    // Optional with defaults
    DATABASE_URL: z
        .string()
        .default("file:./prisma/dev.db"),

    SQLITE_WAL_MODE: z
        .enum(["true", "false"])
        .default("true"),

    // better-auth refuses every sign-in with another scheme, and "host:3000" parses as one.
    BETTER_AUTH_URL: z
        .url({ protocol: /^https?$/, error: "it is no address with http:// or https://, like https://backup.example.com" })
        .optional(),

    TRUSTED_ORIGINS: z
        .string()
        .optional(),

    LOG_LEVEL: z
        .enum(["debug", "info", "warn", "error"])
        .default("info"),

    TZ: z
        .string()
        .default("UTC"),

    PORT: z
        .string()
        .refine((value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535, "it is no port between 1 and 65535")
        .default("3000"),

    TMPDIR: z
        .string()
        .optional(),

    DISABLE_HTTPS: z
        .enum(["true", "false"])
        .default("false"),

    CERTS_DIR: z
        .string()
        .default("/data/certs"),

    DATA_DIR: z
        .string()
        .default("/data"),

    // Blocks browser-facing email/password sign-in and sign-up. Server-side
    // auth.api calls (admin user creation, password reset) stay available.
    DISABLE_EMAIL_LOGIN: z
        .enum(["true", "false"])
        .default("false"),

    // providerId of the SSO provider the login page redirects to automatically.
    // Only the format is checked here - whether the provider actually exists is
    // verified against the database in startup-checks.ts.
    OIDC_AUTO_REDIRECT: z
        .string()
        .regex(/^[a-z0-9-_]+$/, "it is no ID of a sign-in provider (lowercase letters, numbers, dashes and underscores)")
        .optional(),
});

export type ValidatedEnv = z.infer<typeof envSchema>;

const REQUIRED = ["BETTER_AUTH_SECRET", "ENCRYPTION_KEY"];

/** What `settleEnvironment` changed, until `validateEnvironment` writes it to the log. */
const notes = processState("env.notes", () => [] as string[]);

/** The address without what follows the host, null when nothing does. DBackup answers only at the root. */
function withoutPath(address: string): string | null {
    const { pathname, search, hash, origin } = new URL(address);
    return pathname === "/" && !search && !hash ? null : origin;
}

/**
 * Takes the optional variables with a value DBackup cannot use out of `process.env`, so a typo or an
 * empty line like `LOG_LEVEL=` leaves the default in place instead of stopping the start. The rest of
 * the app reads `process.env` itself, some of it while its modules load, so `env-settled.ts` runs this
 * before any of them. An empty value counts as not set and is not worth a note.
 */
export function settleEnvironment(): void {
    const issues = envSchema.safeParse(process.env).error?.issues ?? [];
    const defaults = envSchema.partial({ BETTER_AUTH_SECRET: true, ENCRYPTION_KEY: true }).parse({}) as Record<string, string | undefined>;
    for (const { path: [name], message } of issues) {
        const key = String(name);
        if (REQUIRED.includes(key) || process.env[key] === undefined) continue;
        if (process.env[key]?.trim()) {
            const instead = key === "BETTER_AUTH_URL" ? "http://localhost:3000, so signing in works only there" : defaults[key] ?? "nothing";
            notes.push(`${key} is ignored: ${message}. DBackup uses ${instead}.`);
        }
        delete process.env[key];
    }

    const address = process.env.BETTER_AUTH_URL;
    const root = address && URL.canParse(address) ? withoutPath(address) : null;
    if (root) {
        notes.push(`BETTER_AUTH_URL names a path, but DBackup runs only at the root of an address. It uses ${root}.`);
        process.env.BETTER_AUTH_URL = root;
    }
}

/**
 * Validates environment variables at startup.
 * Logs a warning for every optional variable it ignores and throws on a missing or invalid required one.
 * Returns the validated env object.
 */
export function validateEnvironment(): ValidatedEnv {
    log.info("Validating environment variables...");

    settleEnvironment();
    const changed = notes.splice(0);
    for (const note of changed) log.warn(`ENV warning: ${note}`);

    const result = envSchema.safeParse(process.env);
    if (!result.success) {
        const critical = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
        const errorMsg = [
            "╔══════════════════════════════════════════════════════════╗",
            "║         MISSING REQUIRED ENVIRONMENT VARIABLES          ║",
            "╠══════════════════════════════════════════════════════════╣",
            ...critical.map(e => `║  ✗ ${e.padEnd(54)}║`),
            "╠══════════════════════════════════════════════════════════╣",
            "║  See: https://docs.dbackup.app/user-guide/installation      ║",
            "╚══════════════════════════════════════════════════════════╝",
        ].join("\n");

        log.error(`Missing required environment variables:\n${errorMsg}`);
        throw new Error(`Startup aborted: ${critical.join(", ")}`);
    }

    // An address the browser does not use breaks the redirects, and plain HTTP the Secure cookies.
    const authUrl = authUrlWarning(process.env);
    if (authUrl && !changed.some((note) => note.startsWith("BETTER_AUTH_URL is ignored"))) log.warn(`ENV warning: ${authUrl}`);

    log.info("Environment validation passed");
    return result.data;
}
