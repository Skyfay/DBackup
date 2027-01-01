import { auth } from "@/lib/auth";
import { safeNextPath } from "@/lib/auth/sign-in-target";
import { requestHeaders } from "@/lib/server/request-headers";
import { getLoginPageModel, type LoginPageModel } from "@/services/auth/login-page-service";
import type { PageAnswer } from "./page-answer";

/**
 * The login page, and the first start while nobody has an account. `next` names the page to go to
 * after signing in, like an invitation, and only a path of this site counts. Someone signed in
 * already goes there at once.
 */
export async function loginPage({ next: wanted }: { next?: unknown }): Promise<PageAnswer<{ model: LoginPageModel; next: string | null }>> {
    const next = safeNextPath(wanted);
    let session = null;
    try {
        session = await auth.api.getSession({ headers: await requestHeaders() });
    } catch {
        // A failed session check shows the login page.
    }
    if (session) return { goTo: next ?? "/dashboard" };
    return { props: { model: await getLoginPageModel(), next } };
}
