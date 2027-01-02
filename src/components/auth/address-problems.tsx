import type { AuthError, LoginProblem } from "./login-problems";

/**
 * A sign-in DBackup refused because of the address it is open at, see `main-address-guard.ts`. The
 * main address is in the answer only when the open one is in `TRUSTED_ORIGINS`.
 */

const OTHER_TITLE = "Open DBackup at its main address";
const UNKNOWN_TITLE = "DBackup does not know this address";

function Variable({ children }: { children: string }) {
    return <code className="font-mono text-[11px]">{children}</code>;
}

const mainOf = (error: AuthError) => (error.code === "OTHER_ADDRESS" ? error.mainAddress : undefined);

/**
 * What the login page says, null when the address is not the problem. `way` starts the sentence for
 * a way in that works only at the main address, like "Passkeys work".
 */
export function addressProblem(error: AuthError, way?: string): LoginProblem | null {
    const main = mainOf(error);
    if (main) {
        return {
            title: OTHER_TITLE,
            text: (
                <>
                    {way ?? "Signing in works"} only at{" "}
                    <a href={main} className="font-medium text-foreground underline underline-offset-4">{main}</a>, not at the address you opened. An admin changes the main address with{" "}
                    <Variable>BETTER_AUTH_URL</Variable>.
                </>
            ),
        };
    }
    if (error.code !== "INVALID_ORIGIN") return null;
    return {
        title: UNKNOWN_TITLE,
        text: (
            <>
                You opened {window.location.origin}. Open DBackup at its own address, or an admin sets this one as <Variable>BETTER_AUTH_URL</Variable>
                {/* A further address would not help a way in that works only at the main one. */}
                {!way && <> or adds it to <Variable>TRUSTED_ORIGINS</Variable></>} and restarts DBackup.
            </>
        ),
    };
}

/** The same as a message in the profile. `way` starts the sentence, like "Passkeys work". */
export function addressMessage(error: AuthError, way: string): { title: string; text: string } | null {
    const main = mainOf(error);
    if (main) return { title: OTHER_TITLE, text: `${way} only at ${main}.` };
    if (error.code === "INVALID_ORIGIN") return { title: UNKNOWN_TITLE, text: "An admin sets it as BETTER_AUTH_URL and restarts DBackup." };
    return null;
}
