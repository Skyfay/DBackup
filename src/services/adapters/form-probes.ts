/**
 * What a connection form asks a server before it is saved, beside the connection test: which
 * databases its login sees and whether the storage makes snapshots. The config comes from the
 * caller with the host it names, so the caller checks first who may try it. Each answers with the
 * call to make or why there is none, so the caller writes the audit entry around the call alone.
 */

import { registerAdapters } from "@/lib/adapters";
import { answerOf } from "@/lib/adapters/adapter-answer";
import { applyStoredSecrets, overlayCredentialsOnConfig } from "@/lib/adapters/config-resolver";
import type { DatabaseAdapter, StorageAdapter } from "@/lib/core/interfaces";
import { registry } from "@/lib/core/registry";
import { withHost } from "@/lib/transport";
import { assertOffSharedLoginsOfForm } from "@/services/adapters/shared-login";
import { markFormHostKey } from "@/services/adapters/ssh-host-key-service";

registerAdapters();

/** Probing talks to a remote RPC service that may not answer at all. */
const SNAPSHOT_TIMEOUT_MS = 30_000;

export interface ConnectionForm {
    adapterId: string;
    config: Record<string, unknown>;
    /** The saved connection the form edits. */
    configId?: string | null;
    primaryCredentialId?: string | null;
    sshCredentialId?: string | null;
}

type NoCall = { ok: false; reason: "adapter-missing" | "unsupported" };

/**
 * The databases the login of a form sees. `mayFillSecrets` says that the caller may change the
 * saved connection, whose secrets then fill the gaps of the form.
 *
 * @throws ValidationError for a login or a host the form may not use.
 */
export async function listFormDatabases(form: ConnectionForm, mayFillSecrets: boolean): Promise<{ ok: true; list: () => Promise<string[]> } | NoCall> {
    const { adapterId, config, configId, primaryCredentialId = null, sshCredentialId = null } = form;
    // The login of a destination shared with customers never signs in at a host of a form.
    await assertOffSharedLoginsOfForm({ primaryCredentialId, sshCredentialId }, { adapterId, config, configId });
    const adapter = registry.get(adapterId) as DatabaseAdapter | undefined;
    if (!adapter) return { ok: false, reason: "adapter-missing" };
    const listDatabases = adapter.getDatabases;
    if (!listDatabases) return { ok: false, reason: "unsupported" };

    // Same reason as in the connection test: a saved source submits the secrets held in its own
    // config missing, because they are redacted on the way to the browser.
    const submitted = configId && mayFillSecrets
        ? await applyStoredSecrets(adapterId, configId, { ...config }, { primaryCredentialId, sshCredentialId })
        : { ...config };
    const merged = await overlayCredentialsOnConfig(adapterId, submitted, primaryCredentialId, sshCredentialId);
    // The saved login goes only to the SSH server whose key the connection pinned, like on a run.
    await markFormHostKey(adapterId, merged, configId ?? null);
    return { ok: true, list: () => answerOf(adapterId, "list databases", () => withHost(adapter, merged, (host) => listDatabases(merged, host))) };
}

/**
 * Whether the storage of a form makes snapshots, with the config it is asked with for the audit entry.
 *
 * @throws ValidationError for a login or a host the form may not use.
 */
export async function checkFormSnapshot(form: ConnectionForm): Promise<{ ok: true; config: unknown; run: () => Promise<{ supported: boolean; message?: string }> } | NoCall> {
    const { adapterId, config, primaryCredentialId = null, sshCredentialId = null } = form;
    await assertOffSharedLoginsOfForm({ primaryCredentialId, sshCredentialId }, { adapterId, config });
    const adapter = registry.get(adapterId) as StorageAdapter | undefined;
    if (!adapter) return { ok: false, reason: "adapter-missing" };
    const supportsSnapshot = adapter.supportsSnapshot?.bind(adapter);
    if (!supportsSnapshot) return { ok: false, reason: "unsupported" };

    const merged = await overlayCredentialsOnConfig(adapterId, { ...config }, primaryCredentialId, sshCredentialId);
    return {
        ok: true,
        config: merged,
        run: () => Promise.race([
            // What the server says goes back to the form, a failure of DBackup itself does not.
            answerOf(adapterId, "check snapshots", () => supportsSnapshot(merged, "")),
            new Promise<{ supported: false; message: string }>((resolve) => setTimeout(
                () => resolve({ supported: false, message: "The snapshot check timed out after 30s. Check that the server is reachable and its VSS agent service is running." }),
                SNAPSHOT_TIMEOUT_MS
            )),
        ]),
    };
}
