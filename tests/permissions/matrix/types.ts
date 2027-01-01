import type { Permission } from "@/lib/auth/permissions";

/** One right, or a list of which any one is enough. */
export type Need = Permission | readonly Permission[];

/** What every kind of row may say on top of who gets in. */
interface Notes {
    /**
     * Rights the code of the entry point names that do not decide who gets in, each with what they
     * decide instead. A right that only another variant of the entry point needs is not repeated.
     */
    also?: Partial<Record<Permission, string>>;
    /**
     * A platform admin in All tenants changes records of tenants here, with why. Everywhere else
     * they only read, and are refused where a row needs a right All tenants does not give.
     */
    writesInAllTenants?: string;
    /**
     * Someone with the first right of the row, or with every right where only a platform admin gets
     * in, is refused only after a read of a server, with why it cannot come before. Everywhere else
     * a refusal reaches nothing outside.
     */
    readsFirst?: string;
}

/** An entry point that asks for rights. */
export interface RightsRow extends Notes {
    /** Every one of them is needed. A list inside means any one of its rights. */
    needs: readonly Need[];
    /** What it needs in All tenants instead, when a platform group gives other rights there than in a tenant. */
    inAllTenants?: readonly Need[];
    /** Answers 404 instead of 403 to whoever may not see the record, so nobody finds out which ids exist. */
    hides?: true;
    /**
     * A route works with an API key that holds the rights. `false` when no key ever gets in, `"home"`
     * when only a key of the home tenant does. A Server Action never takes a key.
     */
    apiKey?: false | "home";
}

/** An entry point only a platform admin with a session gets into, whatever rights a group gives. */
export interface PlatformAdminRow extends Notes {
    platformAdmin: true;
    /** Like in `RightsRow`. */
    hides?: true;
}

/** An entry point for everyone who is signed in, with what it is limited to. */
export interface SelfRow extends Notes {
    self: string;
}

/** An entry point without a sign-in, with why that is fine. */
export interface OpenRow extends Notes {
    open: string;
}

/** An entry point that refuses everyone in this case, a platform admin too, with why. */
export interface ClosedRow extends Notes {
    closed: string;
    /** Like in `RightsRow`. */
    hides?: true;
}

export type Row = RightsRow | PlatformAdminRow | SelfRow | OpenRow | ClosedRow;

/** The rows of an entry point whose rights depend on what it is asked, by the name of the case. */
export type Variants = { readonly [name: string]: Row };

/**
 * The rows of one area. A route is named like `GET /api/jobs/[id]`, a Server Action by its file in
 * `src/app/actions` and its name, like `auth/user.ts deleteUser`.
 */
export type Area = { readonly [entryPoint: string]: Row | Variants };

/** Whether an entry point has a single row, not one for each case. */
export const isRow = (value: Row | Variants): value is Row => ["needs", "platformAdmin", "self", "open", "closed"].some((kind) => kind in value);

/** The rows of an entry point with the name of their case, an empty name for the only one. */
export const rowsOf = (value: Row | Variants): [string, Row][] => (isRow(value) ? [["", value]] : Object.entries(value));
