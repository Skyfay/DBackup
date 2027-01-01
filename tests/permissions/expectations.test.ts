// @vitest-environment node
/**
 * The judgement of `exact-rights.test.ts` on made up answers: a test that passes everything would
 * look just as green as an app without a gap.
 */
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { CONFIG_BACKUP_ADMIN_ONLY } from "@/lib/server/config-backup-guard";
import { expectationsOf, problemsOf, type Expectation } from "./expectations";
import { OWN_MARK, type Answer } from "./harness";
import type { EntryPoint } from "./inventory";
import type { Row } from "./matrix/types";

const { JOBS, PLATFORM, PROFILE, SETTINGS, SOURCES, STORAGE, USERS } = PERMISSIONS;
const route = { kind: "route", key: "GET /api/probe" } as EntryPoint;
const action = { kind: "action", key: "probe.ts save" } as EntryPoint;
const answer = (given: Partial<Answer>): Answer => ({ status: 200, ok: true, text: "{}", refusals: [], writes: [], outside: [], errors: [], undescribed: [], ...given });
const wants = (want: Expectation["want"]): Expectation => ({ who: "someone", caller: "session", held: [], want });
const row: Row = { needs: [JOBS.READ] };

describe("who a row is tried with", () => {
    const callers = (given: Row, want: Expectation["want"], kind: EntryPoint["kind"] = "route") =>
        expectationsOf(given, kind).filter((expected) => expected.want === want);

    it("takes each needed right away on its own", () => {
        const refused = callers({ needs: [JOBS.READ, STORAGE.READ] }, "refused").filter((expected) => expected.caller === "session" && expected.held.length > 0);
        expect(refused.map(({ held }) => [held.includes(JOBS.READ), held.includes(STORAGE.READ)])).toEqual([[false, true], [true, false]]);
    });

    it("tries each right of a list where any one is enough, and takes all of them away together", () => {
        const either: Row = { needs: [[JOBS.READ, JOBS.WRITE]] };
        expect(callers(either, "in").filter(({ caller }) => caller === "session").map(({ held }) => held)).toEqual([[JOBS.READ], [JOBS.WRITE]]);
        expect(callers(either, "refused").some(({ held }) => held.length > 0 && !held.includes(JOBS.READ) && !held.includes(JOBS.WRITE))).toBe(true);
    });

    it("lets no API key into an action, and into a route only as its row says", () => {
        const keys = (given: Row, kind: EntryPoint["kind"]) => expectationsOf(given, kind).filter(({ caller, want }) => want === "in" && (caller === "apiKey" || caller === "homeApiKey")).map(({ caller }) => caller);
        expect(keys(row, "action")).toEqual([]);
        expect(keys(row, "route")).toEqual(["apiKey"]);
        expect(keys({ needs: [SETTINGS.READ], apiKey: "home" }, "route")).toEqual(["homeApiKey"]);
        expect(keys({ ...row, apiKey: false }, "route")).toEqual([]);
    });

    it("refuses every right a group gives where only a platform admin gets in", () => {
        expect(callers({ platformAdmin: true }, "in").map(({ caller }) => caller)).toEqual(["platformAdmin"]);
    });

    it("gives a platform group in All tenants its reads there, and nothing a tenant alone gives", () => {
        const group = (given: Row) => expectationsOf(given, "route").filter(({ caller }) => caller === "groupAllTenants").map(({ want, held }) => [want, held.includes(JOBS.READ)]);
        expect(group(row)).toEqual([["refused", false], ["writes nothing", true]]);
        expect(group({ needs: [JOBS.WRITE] })).toEqual([["refused", true]]);
        expect(group({ platformAdmin: true })).toEqual([["refused", true]]);
    });

    it("asks for other rights in All tenants where the row names them", () => {
        const accounts: Row = { needs: [[USERS.WRITE, PLATFORM.ACCOUNTS_WRITE]], inAllTenants: [PLATFORM.ACCOUNTS_WRITE] };
        const refused = callers(accounts, "refused").filter(({ caller }) => caller === "groupAllTenants");
        expect(refused.map(({ held }) => [held.includes(USERS.WRITE), held.includes(PLATFORM.ACCOUNTS_WRITE)])).toEqual([[true, false]]);
        expect(callers(accounts, "in").filter(({ caller }) => caller === "groupAllTenants")).toHaveLength(1);
    });

    it("lets a refusal come after a read only where the row says so, and only for whoever may ask at all", () => {
        const needs = [STORAGE.RESTORE, SOURCES.WRITE];
        expect(expectationsOf({ needs }, "route").some(({ mayReachOut }) => mayReachOut)).toBe(false);
        const late = callers({ needs, readsFirst: "the backup names its databases" }, "refused").filter(({ caller }) => caller === "session");
        expect(late.map(({ held, mayReachOut }) => [held.includes(STORAGE.RESTORE), mayReachOut])).toEqual([[false, false], [false, false], [true, true]]);
    });

    it("tries a row about the own profile without the rights a platform group brings along", () => {
        const [without] = callers({ needs: [PROFILE.UPDATE_NAME] }, "refused").filter(({ held }) => held.length > 0);
        expect(without.held).not.toContain(SETTINGS.READ);
    });
});

describe("what an answer is taken for", () => {
    it("notices someone who gets in without the right", () => {
        expect(problemsOf(route, row, wants("refused"), answer({}))).toHaveLength(1);
        expect(problemsOf(action, row, wants("refused"), answer({ text: `{"success":true}` }))).toHaveLength(1);
    });

    it("notices a check that is stricter than the row", () => {
        expect(problemsOf(route, row, wants("in"), answer({ status: 403, ok: false }))).toHaveLength(1);
        expect(problemsOf(action, row, wants("in"), answer({ status: -1, ok: false, text: "PermissionError: no" }))).toHaveLength(1);
    });

    it("notices a refusal that came too late, or with data of the tenant", () => {
        const refused = { status: 403, ok: false };
        expect(problemsOf(route, row, wants("refused"), answer({ ...refused, writes: ["AuditLog.create"] }))).toEqual([]);
        expect(problemsOf(route, row, wants("refused"), answer({ ...refused, writes: ["Job.delete"] }))).toHaveLength(1);
        expect(problemsOf(route, row, wants("refused"), answer({ ...refused, outside: ["connect"] }))).toHaveLength(1);
        expect(problemsOf(route, row, wants("refused"), answer({ ...refused, text: OWN_MARK }))).toHaveLength(1);
        const late = { ...wants("refused"), mayReachOut: true };
        expect(problemsOf(route, row, late, answer({ ...refused, outside: ["connect"] }))).toEqual([]);
        expect(problemsOf(route, row, late, answer({ ...refused, writes: ["Job.delete"] }))).toHaveLength(1);
    });

    it("takes no other failure for a refusal", () => {
        for (const status of [400, 404, 500]) expect(problemsOf(route, row, wants("refused"), answer({ status, ok: false }))).toHaveLength(1);
        expect(problemsOf(action, row, wants("refused"), answer({ ok: false, text: `{"success":false,"error":"Invalid request"}` }))).toHaveLength(1);
        expect(problemsOf(action, row, wants("refused"), answer({ status: -1, ok: false, text: "TypeError: x is undefined" }))).toHaveLength(1);
    });

    it("takes a missing record for a refusal only where the row says so", () => {
        const gone = answer({ status: 404, ok: false });
        expect(problemsOf(route, row, wants("refused"), gone)).toHaveLength(1);
        expect(problemsOf(route, { ...row, hides: true }, wants("refused"), gone)).toEqual([]);
    });

    it("takes a refusal of every record of a bulk route for one, and no other failure of it", () => {
        const bulk = (error: string) => answer({ ok: false, text: JSON.stringify({ success: true, data: { deleted: [], failed: [{ path: "a", error }] } }) });
        expect(problemsOf(route, row, wants("refused"), bulk(CONFIG_BACKUP_ADMIN_ONLY))).toEqual([]);
        expect(problemsOf(route, row, wants("refused"), bulk("The file is locked."))).toHaveLength(1);
    });

    it("does not count a check whose result nobody looked at", () => {
        expect(problemsOf(action, row, wants("refused"), answer({ refusals: ["Permission denied: jobs:read required"] }))).toHaveLength(1);
    });

    it("notices a write into a tenant from All tenants", () => {
        expect(problemsOf(route, row, wants("writes nothing"), answer({ writes: ["Job.update"] }))).toHaveLength(1);
        expect(problemsOf(route, row, wants("writes nothing"), answer({ writes: ["AuditLog.create"] }))).toEqual([]);
    });
});
