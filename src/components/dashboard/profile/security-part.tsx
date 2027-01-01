"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, ShieldOff, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { togglePasskeyTwoFactor } from "@/client/actions/auth/user";
import { SwitchRow } from "@/components/adapter/setting-switches";
import { PartFrame } from "@/components/dashboard/settings/settings-frame";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { authClient } from "@/lib/auth/client";
import { wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";
import { cn } from "@/lib/utils";
import type { ProfileModel } from "@/services/user/profile-model";
import { PasskeysSection, usePasskeys } from "./passkeys-section";
import { BackupCodesDialog, PasswordDialog, SecretField, TwoFactorOffDialog, TwoFactorOnDialog } from "./security-dialogs";
import { SignInProviders } from "./sign-in-providers";

const log = logger.child({ component: "security-part" });

interface BlockProps {
    icon: React.ComponentType<{ className?: string }>;
    title: string;
    text: string;
    /** A second factor that is on, in green. */
    on?: boolean;
    setting: string;
    children?: React.ReactNode;
}

/** One way in: its icon, what it is right now and its buttons. */
function Block({ icon: Icon, title, text, on = false, setting, children }: BlockProps) {
    return (
        <div data-setting={setting} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
            <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", on ? "bg-success/12 text-success" : "border bg-muted/50 text-muted-foreground")} aria-hidden="true">
                <Icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{title}</p>
                <p className="text-xs text-muted-foreground">{text}</p>
            </div>
            {children && <div className="flex flex-wrap gap-2">{children}</div>}
        </div>
    );
}

/**
 * How the viewer signs in: the password, the authenticator app with its backup codes, whether a
 * passkey counts as the second factor, the passkeys and the providers linked to them. What the group
 * does not allow stays visible without its buttons.
 */
export function SecurityPart({ model }: { model: ProfileModel }) {
    const router = useRouter();
    const { data: session, refetch } = authClient.useSession();
    const { passkeys, load } = usePasskeys();
    const { can, hasPassword } = model;
    const twoFactor = session ? !!session.user.twoFactorEnabled : model.user.twoFactorEnabled;
    const passkeyFactor = session ? !!(session.user as { passkeyTwoFactor?: boolean | null }).passkeyTwoFactor : model.user.passkeyTwoFactor;
    // A passkey as the second factor sets the flag of better-auth too, without a code of an app behind it.
    const app = twoFactor && !passkeyFactor;
    const [dialog, setDialog] = useState<"password" | "on" | "off" | "codes" | "passkey-off" | null>(null);
    const [switching, setSwitching] = useState(false);
    const [password, setPassword] = useState("");

    const changed = () => {
        void refetch();
        router.refresh();
    };

    // Turning it off asks for the password first, like the authenticator app.
    const switchPasskeyFactor = async (checked: boolean) => {
        if (!checked && dialog !== "passkey-off") return setDialog("passkey-off");
        setSwitching(true);
        try {
            const result = await togglePasskeyTwoFactor(model.user.id, checked, checked ? undefined : password);
            if (!result.success) {
                toast.error(result.error || "That did not work.");
                return;
            }
            toast.success(checked ? "A passkey counts as the second factor" : "A passkey no longer counts as the second factor");
            setDialog(null);
            setPassword("");
            changed();
        } catch (error) {
            log.warn("Switching the passkey factor failed", {}, wrapError(error));
            toast.error("That did not work.");
        } finally {
            setSwitching(false);
        }
    };

    // Without an authenticator app the switch turns the second factor on or off, which the group may keep as it is.
    const keepsFactor = !app && !can.manage2FA;
    const factorHint = app
        ? "Turn off the authenticator app first, one second factor is enough."
        : keepsFactor
        ? `Your group may not turn ${passkeyFactor ? "off" : "on"} your second factor.`
        : passkeys && passkeys.length === 0
            ? "Add a passkey first."
            : "Sign in with the password and a passkey instead of a code from the app.";

    return (
        <PartFrame part="security">
            {hasPassword ? (
                <>
                    <div className="overflow-hidden rounded-lg border">
                        <Block icon={KeyRound} title="Password" text={can.updatePassword ? "Change it with the one you have now." : "Your group may not change your password."} setting="profile.password">
                            {can.updatePassword && <Button type="button" variant="outline" size="sm" onClick={() => setDialog("password")}>Change password</Button>}
                        </Block>
                    </div>
                    <div className="divide-y overflow-hidden rounded-lg border">
                        <Block
                            icon={Smartphone}
                            title="Authenticator app"
                            on={app}
                            text={app ? "On. After the password DBackup asks for a code from the app." : passkeyFactor ? "Off. A passkey is the second factor instead." : "Off. Only your password protects the account."}
                            setting="profile.authenticator"
                        >
                            {can.manage2FA && (app ? (
                                <>
                                    <Button type="button" variant="outline" size="sm" onClick={() => setDialog("codes")}>New backup codes</Button>
                                    <Button type="button" variant="ghost-destructive" size="sm" onClick={() => setDialog("off")}>Turn off</Button>
                                </>
                            ) : (
                                <Button type="button" variant="outline" size="sm" disabled={passkeyFactor} title={passkeyFactor ? "A passkey counts as the second factor already." : undefined} onClick={() => setDialog("on")}>
                                    Turn on
                                </Button>
                            ))}
                        </Block>
                        <div data-setting="profile.passkey-factor">
                            <SwitchRow
                                title="A passkey counts as the second factor"
                                description={factorHint}
                                checked={passkeyFactor}
                                onCheckedChange={(checked) => void switchPasskeyFactor(checked)}
                                disabled={!can.managePasskeys || switching || keepsFactor || (!passkeyFactor && (app || !passkeys || passkeys.length === 0))}
                            />
                        </div>
                    </div>
                </>
            ) : (
                <p className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm text-muted-foreground">
                    You sign in without a password, with a passkey or a provider, so no second factor applies.
                </p>
            )}

            <PasskeysSection userId={model.user.id} canManage={can.managePasskeys} canEndFactor={can.manage2FA} passkeyFactor={passkeyFactor} hasPassword={hasPassword} passkeys={passkeys} reload={load} onFactorChanged={changed} />

            {model.showSignInProviders && <SignInProviders canManage={can.manageSso} />}

            <PasswordDialog open={dialog === "password"} onOpenChange={(open) => setDialog(open ? "password" : null)} rules={model.passwordPolicy} owner={model.user} />
            <TwoFactorOnDialog open={dialog === "on"} onOpenChange={(open) => setDialog(open ? "on" : null)} onDone={changed} />
            <TwoFactorOffDialog open={dialog === "off"} onOpenChange={(open) => setDialog(open ? "off" : null)} onDone={changed} />
            <BackupCodesDialog open={dialog === "codes"} onOpenChange={(open) => setDialog(open ? "codes" : null)} />
            <ConfirmDialog
                open={dialog === "passkey-off"}
                onOpenChange={(open) => {
                    if (!open) setPassword("");
                    setDialog(open ? "passkey-off" : null);
                }}
                icon={ShieldOff}
                destructive
                title="Stop counting a passkey as the second factor?"
                note="Only your password protects the account then"
                confirmLabel="Turn off"
                isPending={switching}
                disabled={!password}
                onConfirm={() => void switchPasskeyFactor(false)}
            >
                <SecretField label="Your password" value={password} onChange={setPassword} autoFocus />
            </ConfirmDialog>
        </PartFrame>
    );
}
