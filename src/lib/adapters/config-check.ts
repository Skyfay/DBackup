import { z } from "zod";
import { ValidationError } from "@/lib/logging/errors";
import { getAdapterDefinition } from "./definitions";
import { slotKeysOf } from "./credential-keys";
import { configFieldLabel } from "./field-label";
import { hasControlCharacter, isPortOrDefault } from "./command-values";
import { sqliteFilesProblem } from "./database/sqlite/databases";

/**
 * The check of a connection config before it is stored, against the Zod schema of its adapter.
 * The form checks the same schema in the browser, but a request to the API can carry anything,
 * and the adapters take a stored config as it is: Zod defaults and coercion never run at run time.
 *
 * Only checked, never stored as parsed. The parse fills in defaults, coerces values and drops keys
 * the schema does not name, so storing its result would change configs nobody touched: a field
 * of an earlier version the adapter still reads, like the `uri` of MongoDB or a flag kept in the
 * config, would be gone, and a default that appears changes what the audit entry of the next edit
 * and the address check of `stored-secrets.ts` compare. So the config is stored as the request sent
 * it, merged with its stored secrets, once it fits.
 *
 * The keys a credential profile fills in are optional here, like in the form, since a profile may
 * supply the password, the key or the user, and a blank one counts as missing. A key the schema
 * does not name passes, an earlier version may have stored it.
 *
 * Beside the schema, `commandFieldProblems` checks the fields that reach command lines whatever the
 * schema of an adapter says: every port a whole number from 1 to 65535, every host and user text
 * without control characters. A copy of a connection and a restore from Recently deleted check only
 * these, since they store a config an earlier version saved, which the schema of today may refuse
 * for a field that never reaches a program. The adapters check what they put into a string a
 * program parses again before they run, see `command-values.ts`.
 */

type Config = Record<string, unknown>;

/** The fields that hold a port, of the connection or of its SSH server. */
const PORT_KEYS = ["port", "sshPort"] as const;

/** The fields that hold a host or a login name. */
const NAME_KEYS = ["host", "sshHost", "user", "username", "sshUsername"] as const;

/**
 * Names DBackup once gave to what it sets for a single call, like the `known_hosts` file of rsync or
 * the checked address it dials. Those live under symbols now, which JSON cannot carry, but a config
 * that brings one of these names is refused, so no later reader of a text key can be handed one.
 */
const RUNTIME_KEYS = ["knownHostsFile", "strictHostKey", "onHostKeyRefused", "dialAddress", "tlsServerName"] as const;

const blank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/**
 * The fields of a config whose value reaches a command line and cannot, as `label: problem`. Never
 * names a value.
 */
export function commandFieldProblems(config: Config): string[] {
    const problems: string[] = [];
    for (const key of PORT_KEYS) {
        if (!isPortOrDefault(config[key])) problems.push(`${configFieldLabel(key)}: must be a whole number from 1 to 65535`);
    }
    for (const key of NAME_KEYS) {
        const value = config[key];
        if (value === undefined || value === null) continue;
        if (typeof value !== "string") problems.push(`${configFieldLabel(key)}: must be text`);
        else if (hasControlCharacter(value)) problems.push(`${configFieldLabel(key)}: cannot hold a line break or another control character`);
    }
    for (const key of RUNTIME_KEYS) {
        if (Object.hasOwn(config, key)) problems.push(`${configFieldLabel(key)}: is set by DBackup for each call and cannot be saved`);
    }
    return problems;
}

/**
 * The schema a stored config of the adapter has to fit, see the module: the schema of the adapter
 * with the keys its credential profiles fill in optional and blank counting as missing.
 */
function savedConfigSchema(adapterId: string): z.ZodObject | null {
    const definition = getAdapterDefinition(adapterId);
    if (!definition) return null;
    const { primary, ssh } = slotKeysOf(adapterId);
    const managed = new Set([...primary, ...ssh]);
    const shape: Record<string, z.ZodType> = { ...(definition.configSchema.shape as Record<string, z.ZodType>) };
    for (const key of managed) {
        if (!shape[key]) continue;
        shape[key] = z.preprocess((value) => (blank(value) ? undefined : value), shape[key].optional());
    }
    return z.object(shape);
}

/** The fields of a config that do not fit the schema of its adapter, as `label: message`. Empty when it fits. */
export function configSchemaProblems(adapterId: string, config: Config): string[] {
    const schema = savedConfigSchema(adapterId);
    if (!schema) return [`Unknown adapter ${adapterId}`];
    const result = schema.safeParse(config);
    if (result.success) {
        // What compares fields with each other, which a schema rebuilt from its shape loses.
        const files = adapterId === "sqlite" ? sqliteFilesProblem(config) : null;
        return files ? [`${configFieldLabel("databases")}: ${files}`] : [];
    }
    const byField = new Map<string, string>();
    for (const issue of result.error.issues) {
        const key = issue.path.length > 0 ? String(issue.path[0]) : "config";
        // Zod words its own messages without the value, and the messages of the schemas never name one.
        if (!byField.has(key)) byField.set(key, issue.message);
    }
    return [...byField].map(([key, message]) => `${configFieldLabel(key)}: ${message}`);
}

const isNested = (value: unknown) => typeof value === "object" && value !== null;

/** The issue codes of Zod that say a value has another type than its field. */
const TYPE_ISSUES: ReadonlySet<string> = new Set(["invalid_type", "invalid_union", "invalid_value"]);

/**
 * The fields of a config of a form whose value has another type than the schema of its adapter
 * gives them, as `label: problem`, with `commandFieldProblems`. Never names a value.
 *
 * A form is tried before it is saved, so it may be incomplete, and this checks no more than the
 * types: a list or an object only where the schema takes one without coercing it, text where the
 * schema wants text. The checks of a form (`hostLocalReason`, `dialedHosts`, `own-data.ts`) and the
 * pins read a field as text, so a host sent as `["127.0.0.1"]` would name no host for them, while
 * the tool that gets it as an argument reads `127.0.0.1`. A key the schema does not name holds no
 * list and no object either. An adapter id without a schema, like the SSH test of a form that names
 * no adapter, is checked the same way.
 */
export function formConfigProblems(adapterId: string, config: Config): string[] {
    const shape = (getAdapterDefinition(adapterId)?.configSchema.shape ?? {}) as Record<string, z.ZodType>;
    const problems: string[] = [];
    for (const [key, value] of Object.entries(config)) {
        if (value === undefined || value === null || typeof value === "string") continue;
        const field = Object.hasOwn(shape, key) ? shape[key] : null;
        const result = field?.safeParse(value);
        if (isNested(value)) {
            // A coercing field takes a list and reads it as its text or number, which is no list.
            if (!result?.success || !isNested(result.data)) problems.push(`${configFieldLabel(key)}: has the wrong type`);
        } else if (result && !result.success && result.error.issues.some((issue) => TYPE_ISSUES.has(issue.code))) {
            problems.push(`${configFieldLabel(key)}: has the wrong type`);
        }
    }
    return [...new Set([...problems, ...commandFieldProblems(config)])];
}

/**
 * Refuses a config of a form whose fields have another type than its adapter gives them, see
 * `formConfigProblems`, before any check or client reads it.
 *
 * @throws ValidationError naming the fields, never their values.
 */
export function assertFormConfigTypes(adapterId: string, config: Config): void {
    const problems = formConfigProblems(adapterId, config);
    if (problems.length > 0) throw new ValidationError(refusal(problems), { field: "config" });
}

/** The sentence that refuses a config, with what is wrong with each field. */
function refusal(problems: string[]): string {
    return `The settings of the connection do not fit. ${problems.map((problem) => problem.replace(/\.$/, "")).join(". ")}.`;
}

/**
 * Refuses a config that does not fit the schema of its adapter, or whose fields that reach command
 * lines do not fit those, see the module. Takes the config the way it will be stored, its stored
 * secrets merged in.
 *
 * @throws ValidationError naming the fields and what is wrong with them, never their values.
 */
export function assertConfigFitsSchema(adapterId: string, config: Config): void {
    const problems = [...new Set([...configSchemaProblems(adapterId, config), ...commandFieldProblems(config)])];
    if (problems.length > 0) throw new ValidationError(refusal(problems), { field: "config" });
}

/**
 * Refuses a config whose fields that reach command lines do not fit, for a path that stores a config
 * an earlier version saved, like a copy or a restore from Recently deleted, see the module.
 *
 * @throws ValidationError naming the fields, never their values.
 */
export function assertCommandFields(config: Config): void {
    const problems = commandFieldProblems(config);
    if (problems.length > 0) throw new ValidationError(refusal(problems), { field: "config" });
}
