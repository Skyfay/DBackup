import { getViewer } from "@/lib/auth/access-control";
import { isEmailLoginDisabled } from "@/lib/auth/env-flags";
import { loginAdapters, providersEndedByInvitation } from "@/services/auth/login-page-service";
import { getPasswordPolicy } from "@/services/auth/password-policy-service";
import { getLoginPicture } from "@/services/system/login-image-service";
import { getInstanceName } from "@/services/system/system-settings-service";
import { InvitationTokenSchema, invitationService } from "@/services/tenant/invitation-service";

/**
 * The page of an invitation link: the tenant and the group it leads to, whether someone is signed
 * in, and whether a new account with a password may be made here. Public on purpose: whoever opens
 * the link may not have an account yet, and the link itself is the right to see what it is for.
 */
export async function invitationPage({ token }: { token?: unknown }) {
    const parsed = InvitationTokenSchema.safeParse(token);
    const [invitation, viewer, instanceName, picture] = await Promise.all([
        parsed.success ? invitationService.preview(parsed.data) : null,
        getViewer(),
        getInstanceName(),
        getLoginPicture(),
    ]);
    const passwordSignUp = !isEmailLoginDisabled();
    return {
        props: {
            look: { instanceName: instanceName || null, picture, adapters: loginAdapters() },
            token: parsed.success ? parsed.data : "",
            invitation,
            signedIn: viewer ? { name: viewer.name, email: viewer.email } : null,
            passwordSignUp,
            // The rules of a new password, only for someone with a working link who may make an account.
            rules: invitation && !viewer && passwordSignUp ? await getPasswordPolicy() : null,
            // The providers of customers' tenants the account stops signing in through once it joins.
            endsProviders: viewer && invitation ? await providersEndedByInvitation(viewer.id, invitation.tenantId) : [],
        },
    };
}
