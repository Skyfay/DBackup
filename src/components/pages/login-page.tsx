import { useSearchParams } from "@/client/navigation";
import { usePageTitle } from "@/client/page-title";
import { useOpenPage, type PageProps } from "@/client/pages";
import { FirstStart } from "@/components/auth/first-start";
import { LoginForm } from "@/components/auth/login-form";
import { LoginLayout } from "@/components/auth/login-panel";
import type { loginPage } from "@/server/pages/login";

/** The login page, and the first start while nobody has an account. */
export function LoginPage({ initial }: { initial: PageProps<typeof loginPage> }) {
    const params = useSearchParams();
    const asked = params.get("next");
    const { model, next } = useOpenPage<typeof loginPage>("login", asked ? `next=${encodeURIComponent(asked)}` : "", initial);
    usePageTitle(model.instanceName);
    return (
        <LoginLayout instanceName={model.instanceName} picture={model.picture} adapters={model.adapters}>
            {model.firstStart ? (
                <FirstStart allowSignUp={model.emailLogin} passwordRules={model.passwordRules} />
            ) : (
                <LoginForm
                    instance={model.instanceName ?? "DBackup"}
                    providers={model.providers}
                    domainRouting={model.domainRouting}
                    emailLogin={model.emailLogin}
                    passkeyLogin={model.passkeyLogin}
                    autoRedirectProviderId={model.autoRedirectProviderId}
                    errorCode={params.get("error") ?? undefined}
                    next={next}
                />
            )}
        </LoginLayout>
    );
}
