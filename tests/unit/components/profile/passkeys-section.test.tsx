import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PasskeysSection } from "@/components/dashboard/profile/passkeys-section";

const mocks = vi.hoisted(() => ({ addPasskey: vi.fn(), success: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error, info: vi.fn() } }));
vi.mock("@/client/actions/auth/user", () => ({ togglePasskeyTwoFactor: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authClient: { passkey: { addPasskey: mocks.addPasskey } } }));

async function addPasskey() {
    const user = userEvent.setup();
    render(<PasskeysSection userId="u1" canManage canEndFactor passkeyFactor={false} hasPassword passkeys={[]} reload={vi.fn(async () => [])} onFactorChanged={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add a passkey" }));
    await user.type(await screen.findByLabelText("Name"), "1Password{Enter}");
}

describe("adding a passkey in the profile", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.addPasskey.mockResolvedValue({ data: {} });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("says that passkeys need HTTPS or localhost when the address blocks them", async () => {
        vi.stubGlobal("PublicKeyCredential", undefined);
        vi.stubGlobal("isSecureContext", false);

        await addPasskey();

        await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Passkeys need HTTPS or localhost. Your browser blocks them at this address."));
        expect(mocks.addPasskey).not.toHaveBeenCalled();
    });

    it("blames the browser only when the address is fine", async () => {
        vi.stubGlobal("PublicKeyCredential", undefined);
        vi.stubGlobal("isSecureContext", true);

        await addPasskey();

        await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("This browser does not support passkeys."));
        expect(mocks.addPasskey).not.toHaveBeenCalled();
    });

    it("names the main address when passkeys do not work at the open one", async () => {
        vi.stubGlobal("PublicKeyCredential", class {});
        mocks.addPasskey.mockResolvedValue({ error: { status: 403, code: "OTHER_ADDRESS", message: "refused", mainAddress: "https://backup.example.ch" } });

        await addPasskey();

        await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Open DBackup at its main address", { description: "Passkeys work only at https://backup.example.ch." }));
        expect(mocks.success).not.toHaveBeenCalled();
    });

    it("asks the browser for the passkey when it can", async () => {
        vi.stubGlobal("PublicKeyCredential", class {});

        await addPasskey();

        await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Passkey added"));
        expect(mocks.addPasskey).toHaveBeenCalledWith({ name: "1Password" });
    });
});
