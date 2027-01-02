/**
 * The SSH login of a connection form, tried before it is saved. The config comes from the caller
 * with the host it names, so the caller checks first who may try it and which saved login goes there.
 */

import { registerAdapters } from "@/lib/adapters";
import { assertConfigOffHost, overlayCredentialsOnConfig } from "@/lib/adapters/config-resolver";
import { checkBackupPath, checkBackupPathShared } from "@/lib/adapters/database/mssql/preflight";
import type { MSSQLConfig } from "@/lib/adapters/definitions";
import { hostOf } from "@/lib/adapters/dialed-hosts";
import type { DatabaseAdapter } from "@/lib/core/interfaces";
import { registry } from "@/lib/core/registry";
import { logger } from "@/lib/logging/logger";
import { ValidationError, wrapError } from "@/lib/logging/errors";
import { createHost, resolveTransport, SshHost, type SshConnectionConfig, type TransportSpec } from "@/lib/transport";
import { assertOffSharedLoginsOfForm } from "@/services/adapters/shared-login";
import { assertHostsReachable, tenantReach } from "@/services/tenant/tenant-network";

registerAdapters();

const log = logger.child({ service: "SshTest" });

/**
 * A non-empty path of bounded length, without control characters.
 *
 * Deliberately does not require a leading slash. SQL Server on Windows takes
 * `C:/Backups`, which the rest of the adapter joins with path.posix and would
 * handle - rejecting it here would narrow what works today for no gain, since
 * the path no longer reaches a command line at all.
 *
 * What is left has no legitimate use in a directory name and is worth refusing
 * at the edge rather than further in. Anchored at both ends around one
 * character class, so it cannot backtrack - the same reason path handling
 * elsewhere uses loops instead of `/\/+$/`.
 */
const VALID_BACKUP_PATH = /^[^\0\n\r]{1,4096}$/;

export interface SshTestInput {
    /** The kind of the connection, left out for a login without one, like the one of a file browser. */
    adapterId: string | undefined;
    /** The config of the form with `connectionMode` set to SSH, whatever mode the form names. */
    config: Record<string, unknown>;
    sshCredentialId?: string | null;
    tenantId: string | null;
}

/**
 * Logs in over SSH, and for SQL Server checks its backup folder too, every other adapter only the
 * login. Answers with the host it dialed, for the audit entry.
 *
 * @throws ValidationError for a config, a login or a host the test may not use, so nothing was dialed.
 */
export async function testSshLogin({ adapterId, config: submitted, sshCredentialId, tenantId }: SshTestInput): Promise<SshTestResult & { host: string }> {
    let config = submitted;
    if (adapterId && sshCredentialId) {
        // The login of a destination shared with customers never signs in at a host of a form.
        await assertOffSharedLoginsOfForm({ sshCredentialId }, { adapterId, config });
        try {
            // The profile brings the user, the password and the key, so a form that names one needs none of them.
            config = await overlayCredentialsOnConfig(adapterId, config, null, sshCredentialId) as Record<string, unknown>;
        } catch (error: unknown) {
            // A refusal of the host, like one in the local network of a tenant that may not reach it, says why.
            if (error instanceof ValidationError) throw error;
            log.warn("Failed to overlay SSH credential", { adapterId, sshCredentialId }, wrapError(error));
            throw new ValidationError("Failed to resolve SSH credential profile");
        }
    }
    // A customer never logs in with the keys or the agent of the server DBackup runs on.
    await assertConfigOffHost(adapterId ?? "ssh", config);

    const ssh = sshOf(adapterId, config);
    const { host: sshHost, port: sshPort = 22 } = ssh;
    // The host the login dials, as the transport read it from the config, checked against the
    // local network of the tenant right before it connects, whichever adapter named it.
    await assertHostsReachable(tenantId, [sshHost, hostOf(sshHost)].filter((entry): entry is string => !!entry));
    // And dialed at the address checked at connect time, see `reach-check.ts`.
    const { policy } = await tenantReach(tenantId);
    const spec: TransportSpec = { kind: "ssh", ssh: policy ? { ...ssh, reach: policy } : ssh };

    if (adapterId !== "mssql") return { ...await testGenericSsh(spec.ssh, sshHost, sshPort), host: sshHost };
    // Only SQL Server has a backup directory that both the server and the SSH account have to
    // reach. `backupPath` is the only value of the form that ends up in a remote command line, so
    // an unusable one is answered with a clear message instead of a confusing failure further in.
    // Kept narrow on purpose: only what cannot name a real directory is refused.
    if (config.backupPath !== undefined && !VALID_BACKUP_PATH.test(String(config.backupPath))) {
        throw new ValidationError("Backup path must be a non-empty path without control characters.");
    }
    return { ...await testMssqlSsh(config as unknown as MSSQLConfig, spec, sshHost, sshPort), host: sshHost };
}

/**
 * Where and how the config logs in. Which SSH parameters a config carries is the adapter's own
 * business: SQLite stores mode/host/username where everyone else stores
 * connectionMode/sshHost/sshUsername, so its resolver is asked.
 */
function sshOf(adapterId: string | undefined, config: Record<string, unknown>): SshConnectionConfig {
    const adapter = adapterId ? registry.get(adapterId) as DatabaseAdapter | undefined : undefined;
    let spec: TransportSpec;
    try {
        spec = resolveTransport({ id: adapterId ?? "ssh", transport: adapter?.transport }, config);
    } catch (error: unknown) {
        throw new ValidationError(error instanceof Error ? error.message : "Invalid SSH configuration");
    }
    if (spec.kind !== "ssh") throw new ValidationError("SSH username is required");
    return spec.ssh;
}

/** What a test answers. */
export interface SshTestResult {
    success: boolean;
    message: string;
}

/**
 * Generic SSH test: connect and run a simple echo command.
 */
async function testGenericSsh(sshConfig: SshConnectionConfig, sshHost: string, sshPort: number): Promise<SshTestResult> {
    const host = new SshHost(sshConfig);
    try {
        const result = await host.exec(["echo", "connected"]);

        if (result.code === 0) {
            return {
                success: true,
                message: `SSH connection to ${sshHost}:${sshPort} successful`,
            };
        }

        return {
            success: false,
            message: `SSH connected but test command failed: ${result.stderr.trim()}`,
        };
    } catch (connectError: unknown) {
        const message = connectError instanceof Error ? connectError.message : "SSH connection failed";
        log.warn("SSH test failed", { sshHost }, wrapError(connectError));
        return { success: false, message };
    } finally {
        await host.dispose().catch(() => {});
    }
}

/**
 * MSSQL SSH test: connect and verify the backup directory is usable, since a
 * problem there only surfaces as a missing .bak in the middle of a backup.
 */
async function testMssqlSsh(
    config: MSSQLConfig,
    spec: TransportSpec,
    sshHost: string,
    sshPort: number,
): Promise<SshTestResult> {
    const backupPath = config.backupPath || "/var/opt/mssql/backup";
    const host = createHost(spec);

    try {
        const result = await checkBackupPath(host, backupPath);

        if (!result.readable) {
            return {
                success: false,
                message: `SSH connection to ${sshHost}:${sshPort} successful, but backup path is not accessible: ${backupPath}${result.error ? ` (${result.error})` : ""}`,
            };
        }

        if (!result.writable) {
            return {
                success: false,
                message: `SSH connection to ${sshHost}:${sshPort} successful, but backup path is read-only: ${backupPath}`,
            };
        }

        // Reachable and writable is not the same as "the directory SQL Server
        // writes into". Ask the server itself before reporting success, so a
        // containerized SQL Server with its own copy of this path is caught
        // here rather than halfway through the first backup.
        const shared = await checkBackupPathShared(config, host, backupPath).catch(() => null);

        if (shared && !shared.shared) {
            return {
                success: false,
                message:
                    `SSH connection to ${sshHost}:${sshPort} successful, and ${backupPath} exists over SSH, ` +
                    `but SQL Server does not see the same directory. This is what happens when SQL Server ` +
                    `runs in a container and ${backupPath} is not bind-mounted to the same path on the host. ` +
                    `Use a path that is identical inside the container and on the host.`,
            };
        }

        const verified = shared ? " and shared with SQL Server" : "";
        return {
            success: true,
            message: `SSH connection to ${sshHost}:${sshPort} successful - backup path ${backupPath} is readable, writable${verified}`,
        };
    } catch (connectError: unknown) {
        const message = connectError instanceof Error ? connectError.message : "SSH connection failed";
        log.warn("SSH test failed", { sshHost }, wrapError(connectError));
        return { success: false, message };
    } finally {
        await host.dispose().catch(() => {});
    }
}
