import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { checkPermissionWithContext, getAuthContext, hasPermissionWithContext } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { reachCovers } from "@/lib/auth/platform-group-caps";
import { PermissionError, wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";
import { accountsSeenReach, maySeeAccount, maySeePlatformAccount } from "@/services/user/account-visibility";
import { getUserDetails } from "@/services/user/user-details";
import { logViewOf } from "@/services/audit/log-reach";
import { unauthorized } from "@/lib/server/unauthorized";

const log = logger.child({ route: "users/[id]" });

/**
 * The panel of one user: sign-in methods, open sessions, API keys and their latest activity. Only
 * of an account the caller may see: the people of their tenant with `users:read`, and the accounts
 * the Users tab under Platform lists with `platform-accounts:read`, which like that list takes no
 * API key for it alone.
 */
export async function GET(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
    const { id } = await props.params;
    const requestHeaders = await headers();
    const ctx = await getAuthContext(requestHeaders);
    if (!ctx) return unauthorized();

    try {
        // In All tenants the panel may be of any account of the instance, so it needs the right to see them.
        const ofPlatform = ctx.allTenants
            || (ctx.authMethod === "session" && !hasPermissionWithContext(ctx, PERMISSIONS.USERS.READ) && hasPermissionWithContext(ctx, PERMISSIONS.PLATFORM.ACCOUNTS_READ));
        checkPermissionWithContext(ctx, ofPlatform ? PERMISSIONS.PLATFORM.ACCOUNTS_READ : PERMISSIONS.USERS.READ);
        // An account the caller may not see reads like one that does not exist.
        if (!(await (ofPlatform ? maySeePlatformAccount(ctx, id) : maySeeAccount(ctx, id)))) return NextResponse.json({ success: false, error: "The user no longer exists" }, { status: 404 });
        // The session of the viewer is marked in the list, so the panel never offers to end it.
        const session = ctx.authMethod === "session" ? await auth.api.getSession({ headers: requestHeaders }).catch(() => null) : null;
        // The activity follows the view of the log the caller has, like the Audit log tab.
        // The API keys and the activity are of the open tenant, which the accounts of the platform show only within their reach.
        const withTenantRecords = !ofPlatform || !ctx.tenantId || reachCovers(await accountsSeenReach(ctx), ctx.tenantId);
        const details = await getUserDetails(id, session?.session.id ?? null, Date.now(), await logViewOf(ctx), withTenantRecords);
        if (!details) return NextResponse.json({ success: false, error: "The user no longer exists" }, { status: 404 });
        return NextResponse.json({ success: true, data: details });
    } catch (error: unknown) {
        if (error instanceof PermissionError) return NextResponse.json({ success: false, error: error.message }, { status: 403 });
        log.error("Loading a user failed", { userId: id }, wrapError(error));
        return NextResponse.json({ success: false, error: "The user could not be loaded" }, { status: 500 });
    }
}
