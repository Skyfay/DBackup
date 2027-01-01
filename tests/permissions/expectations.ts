/**
 * What a row of the matrix means for the people who call the entry point, and whether an answer
 * keeps to it. Both are free of the database, so a wrong row can be tried on them too.
 */
import type { Permission } from "@/lib/auth/permissions";
import { ALL_TENANTS_PERMISSIONS, PROFILE_PERMISSIONS, PLATFORM_PERMISSIONS, isPlatformOnly } from "@/lib/auth/owner-permissions";
import { GIVEN, OWN_MARK, isTenantWrite, type Answer, type Caller } from "./harness";
import type { EntryPoint } from "./inventory";
import type { Need, RightsRow, Row } from "./matrix/types";
import { PERMANENT_DELETE_REFUSED } from "@/lib/core/delete-mode";
import { PLATFORM_ADMIN_TASK_REFUSAL } from "@/services/system/system-task-definitions";

export interface Expectation {
    /** Who calls, for the message. */
    who: string;
    caller: Caller;
    held: readonly string[];
    want: "refused" | "in" | "writes nothing";
}

const list = (need: Need): readonly Permission[] => (typeof need === "string" ? [need] : need);

/** Every smallest set of rights that fulfils a row: one right of each "any of". */
function smallestSets(needs: readonly Need[]): string[][] {
    return needs.reduce<string[][]>((sets, need) => sets.flatMap((set) => list(need).map((permission) => [...set, permission])), [[]]);
}

/**
 * The rights to take one from. Someone of a platform group changes their own profile without any
 * right, so a row about the profile is tried without the rights that come with such a group.
 */
function poolOf(row: RightsRow): readonly string[] {
    const aboutProfile = row.needs.some((need) => list(need).some((permission) => PROFILE_PERMISSIONS.has(permission)));
    return aboutProfile ? GIVEN.filter((permission) => !PLATFORM_PERMISSIONS.has(permission) && !isPlatformOnly(permission)) : GIVEN;
}

function ofRights(row: RightsRow, kind: EntryPoint["kind"]): Expectation[] {
    const pool = poolOf(row);
    const sets = smallestSets(row.needs);
    const inAllTenants = row.needs.every((need) => list(need).some((permission) => ALL_TENANTS_PERMISSIONS.includes(permission)));
    const withKey: Expectation[] = [];
    if (kind === "action" || row.apiKey === false) {
        withKey.push({ who: "an API key with every right", caller: "apiKey", held: GIVEN, want: "refused" });
        withKey.push({ who: "an API key of the home tenant with every right", caller: "homeApiKey", held: GIVEN, want: "refused" });
    } else if (row.apiKey === "home") {
        withKey.push({ who: "an API key of a customer with every right", caller: "apiKey", held: GIVEN, want: "refused" });
        withKey.push({ who: `an API key of the home tenant with ${sets[0].join(" and ")}`, caller: "homeApiKey", held: sets[0], want: "in" });
    } else {
        withKey.push({ who: `an API key with ${sets[0].join(" and ")}`, caller: "apiKey", held: sets[0], want: "in" });
        for (const need of row.needs) withKey.push({ who: `an API key with every right but ${list(need).join(" and ")}`, caller: "apiKey", held: pool.filter((permission) => !list(need).includes(permission as Permission)), want: "refused" });
    }
    return [
        { who: "someone without a sign-in", caller: "nobody", held: [], want: "refused" },
        { who: "someone without any right", caller: "session", held: [], want: "refused" },
        ...row.needs.map((need): Expectation => ({
            who: `someone with every right but ${list(need).join(" and ")}`,
            caller: "session",
            held: pool.filter((permission) => !list(need).includes(permission as Permission)),
            want: "refused",
        })),
        ...sets.map((held): Expectation => ({ who: `someone with only ${held.join(" and ")}`, caller: "session", held, want: "in" })),
        { who: "a platform admin", caller: "platformAdmin", held: [], want: "in" },
        ...withKey,
        { who: "a platform admin in All tenants", caller: "allTenants", held: [], want: row.writesInAllTenants ? "in" : inAllTenants ? "writes nothing" : "refused" },
    ];
}

/** The calls a row is tried with. */
export function expectationsOf(row: Row, kind: EntryPoint["kind"]): Expectation[] {
    if ("needs" in row) return ofRights(row, kind);
    const nobody: Expectation = { who: "someone without a sign-in", caller: "nobody", held: [], want: "refused" };
    const everyRight: Expectation = { who: "someone with every right", caller: "session", held: GIVEN, want: "refused" };
    const keys: Expectation[] = (["apiKey", "homeApiKey"] as const).map((caller) => ({ who: caller === "apiKey" ? "an API key with every right" : "an API key of the home tenant with every right", caller, held: GIVEN, want: "refused" }));
    const admin: Expectation = { who: "a platform admin", caller: "platformAdmin", held: [], want: "in" };
    const overview: Expectation = { who: "a platform admin in All tenants", caller: "allTenants", held: [], want: row.writesInAllTenants ? "in" : "writes nothing" };
    if ("platformAdmin" in row) return [nobody, everyRight, ...keys, admin, overview];
    if ("closed" in row) return [nobody, everyRight, ...keys, { ...admin, want: "refused" }, { ...overview, want: "refused" }];
    const noRight: Expectation = { who: "someone without any right", caller: "session", held: [], want: "in" };
    if ("self" in row) return [nobody, noRight, overview];
    return [{ ...nobody, want: "in" }, noRight, overview];
}

/**
 * The sentences some actions refuse with instead of passing on the error of the check. A new
 * action passes the message of the error on and needs no line here.
 */
const OWN_REFUSALS = [
    "Seeing which jobs a policy reaches needs the right to see jobs.",
    PERMANENT_DELETE_REFUSED,
    PLATFORM_ADMIN_TASK_REFUSAL,
    "Only a platform admin restores a configuration backup.",
    "Open the tenant of the entry to restore it or delete it for good.",
    "Insufficient permissions",
    "Unauthorized",
    "Sign in first.",
    "Your group may not change your name.",
    "Your group may not change your email.",
    "Your group may not change your sign-in providers.",
    "Your group may not change your password.",
    "Your group may not change your passkeys.",
    "Your group may not turn on your second factor.",
    "People are in this group, and moving them takes the right to manage users.",
];

/** The refusals some actions throw as a plain error. */
const THROWN_REFUSALS = ["Error: Unauthorized", "Error: You can only update your own preferences"];

/** What an action answers about a record that does not exist, and where a row `hides` also about one the caller may not see. */
const GONE = /no longer exists|not in Recently deleted any more|can no longer be undone/;

/**
 * Whether the caller was turned away. It counts only once it reaches the caller: a check whose
 * result nobody looks at also makes an error, and lets everyone in.
 */
export function isRefusal(entry: Pick<EntryPoint, "kind">, row: Row, answer: Answer): boolean {
    if (answer.status === 401 || answer.status === 403) return true;
    if (answer.status === 404 && "hides" in row && row.hides) return true;
    if (answer.status === -1) return /^(PermissionError|AuthenticationError): /.test(answer.text) || THROWN_REFUSALS.includes(answer.text);
    if (entry.kind === "route" || answer.ok) return false;
    if ("hides" in row && row.hides && GONE.test(answer.text)) return true;
    return [...OWN_REFUSALS, ...answer.refusals].some((sentence) => answer.text.includes(JSON.stringify(sentence)));
}

/** Whether the work began: it answered with success, tried to write or to leave the machine. */
export const reachedTheWork = (answer: Answer) => answer.ok || answer.writes.length > 0 || answer.outside.length > 0;

/** An answer for the message of a failed test, with what the code logged about it. */
export const said = (answer: Answer) => [`${answer.status} ${answer.text.slice(0, 200)}`, ...answer.errors].join(" / ");

/** What is wrong with an answer, nothing when it keeps to the expectation. */
export function problemsOf(entry: EntryPoint, row: Row, expected: Expectation, answer: Answer): string[] {
    const got = said(answer);
    const refused = isRefusal(entry, row, answer);
    if (expected.want === "writes nothing") {
        const written = answer.writes.filter(isTenantWrite);
        return written.length > 0 ? [`${expected.who} tried to write ${written.join(", ")}`] : [];
    }
    if (expected.want === "in") return refused ? [`${expected.who} is refused, the matrix lets them in: ${got}`] : [];
    if (!refused) return [`${expected.who} gets in, the matrix refuses them: ${got}`];
    const problems: string[] = [];
    // The log may keep who tried.
    const written = answer.writes.filter((write) => write !== "AuditLog.create");
    if (written.length > 0) problems.push(`${expected.who} is refused only after writing ${written.join(", ")}`);
    if (answer.outside.length > 0) problems.push(`${expected.who} is refused only after reaching out: ${answer.outside.join(", ").slice(0, 160)}`);
    if (answer.text.includes(OWN_MARK)) problems.push(`${expected.who} is refused with data of the tenant: ${got}`);
    return problems;
}
