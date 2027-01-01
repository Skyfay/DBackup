import { useSearchParams } from "@/client/navigation";
import { usePageTitle } from "@/client/page-title";
import { useOpenPage, type PageProps } from "@/client/pages";
import { InviteStep } from "@/components/auth/invite-step";
import { LoginLayout } from "@/components/auth/login-panel";
import type { invitationPage } from "@/server/pages/invitation";

/** The page of an invitation link, in the look of the login page. */
export function InvitationPage({ initial }: { initial: PageProps<typeof invitationPage> }) {
    const token = useSearchParams().get("token") ?? "";
    const { look, ...step } = useOpenPage<typeof invitationPage>("invitation", `token=${encodeURIComponent(token)}`, initial);
    usePageTitle(look.instanceName);
    return (
        <LoginLayout {...look}>
            <InviteStep {...step} />
        </LoginLayout>
    );
}
