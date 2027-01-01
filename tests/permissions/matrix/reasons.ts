import type { Permission } from "@/lib/auth/permissions";

/** Gives several rights the same reason in `also`. */
export const explain = (reason: string, ...rights: Permission[]): Partial<Record<Permission, string>> => Object.fromEntries(rights.map((right) => [right, reason]));

/** The guard of the saved logins, `saved-login-access.ts`. */
export const APPLIES_LOGIN = "lets a saved login be applied, like the right to change every connection that uses it";
/** The table of `adapter-permissions.ts`, which every guard that asks for a kind reads whole. */
export const KINDS = "stands in the table the right of each kind of connection is looked up in";
export const ONE_TENANT_GUARD = "stands in the guard reading and changing share, a read asks for the right to read and a change for the one to write";
export const PLATFORM_ADMIN_ANYWAY = "is asked first, a platform admin always holds it";
export const WHO_USES = "adds the jobs that use them";
export const WITH_BACKUPS = "adds their backups";
export const IN_ALL_TENANTS = "is asked as well in All tenants, where a platform admin always holds it";
export const CUSTOMER_NAMES = "shows the names of the customers, without it only that there are some";
