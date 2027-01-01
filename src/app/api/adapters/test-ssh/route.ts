import { NextRequest, NextResponse } from "next/server";
import { unauthorized } from "@/lib/server/unauthorized";
import { registry } from "@/lib/core/registry";
import { SshHost, createHost, resolveTransport, type TransportSpec, type SshConnectionConfig } from "@/lib/transport";
import type { DatabaseAdapter } from "@/lib/core/interfaces";
import { headers } from "next/headers";
import { getAuthContext, checkPermissionWithContext, tenantOf } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { checkBackupPath, checkBackupPathShared } from "@/lib/adapters/database/mssql/preflight";
import { MSSQLConfig } from "@/lib/adapters/definitions";
import { assertConfigOffHost, overlayCredentialsOnConfig } from "@/lib/adapters/config-resolver";
import { registerAdapters } from "@/lib/adapters";
import { assertMayApplySavedLogin } from "@/lib/auth/saved-login-access";
import { savedLoginRefusal } from "@/lib/server/config-backup-target-guard";
import { assertOffSharedLoginsOfForm } from "@/services/adapters/shared-login";
import { assertMayReadFormConfig } from "@/lib/auth/form-config-access";
import { hasSshMode } from "@/lib/adapters/ssh-mode";
import { hostOf } from "@/lib/adapters/dialed-hosts";
import { assertHostsReachable, tenantReach } from "@/services/tenant/tenant-network";
import { auditService } from "@/services/audit-service";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { logger } from "@/lib/logging/logger";
import { PermissionError, ValidationError, wrapError } from "@/lib/logging/errors";

registerAdapters();

const log = logger.child({ route: "adapters/test-ssh" });

/** What the test answers when it fails for a reason of DBackup rather than of the SSH server. */
const SSH_TEST_FAILED = "The SSH login could not be tested. The log of DBackup has the details.";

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

export async function POST(req: NextRequest) {
    const ctx = await getAuthContext(await headers());

    if (!ctx) {
        return unauthorized();
    }

    try {
        const body = await req.json();
        const { config, adapterId, sshCredentialId, configId } = body as { config: Record<string, any>; adapterId?: string; sshCredentialId?: string | null; configId?: unknown };

        // The config of a form opens SSH to any host with the login it names, and for SQL Server
        // writes a probe file there. So it is for someone who may change connections of its kind,
        // sources:write for SSH without an adapter, and in one tenant, never All tenants.
        if (adapterId) {
            assertMayReadFormConfig(ctx, adapterId);
            // An adapter without an SSH mode never logs in over SSH, whatever SSH fields its form sends.
            if (!hasSshMode(adapterId)) {
                return NextResponse.json({ success: false, message: "This kind of connection has no SSH mode." }, { status: 400 });
            }
        } else {
            checkPermissionWithContext(ctx, PERMISSIONS.SOURCES.WRITE);
            tenantOf(ctx);
        }

        if (!config) {
            return NextResponse.json(
                { success: false, message: "Missing config" },
                { status: 400 }
            );
        }

        // Resolve SSH credential profile if provided. This overlays sshUsername,
        // sshAuthType, sshPassword, sshPrivateKey, and sshPassphrase from the
        // stored credential record onto the config, so callers using a credential
        // profile do not need to include these fields inline.
        // The test always dials over SSH, whatever mode the form names, so every check below sees
        // that config. A form in direct mode would otherwise keep the SSH host out of the check of
        // the saved login and still have the login sent there.
        let resolvedConfig: Record<string, any> = { ...config, connectionMode: "ssh" };
        if (adapterId && sshCredentialId) {
            await assertMayApplySavedLogin(ctx, { adapterId, config: resolvedConfig, configId }, [sshCredentialId]);
            // The logins of the destination of the configuration backup never sign in to a host of the form.
            const locked = await savedLoginRefusal(ctx, sshCredentialId);
            if (locked) return locked;
            // The login of a destination shared with customers never signs in at a host of a form.
            try {
                await assertOffSharedLoginsOfForm({ sshCredentialId }, { adapterId, config: resolvedConfig });
            } catch (refusal: unknown) {
                if (refusal instanceof ValidationError) return NextResponse.json({ success: false, message: refusal.message }, { status: 400 });
                throw refusal;
            }
            try {
                resolvedConfig = await overlayCredentialsOnConfig(
                    adapterId,
                    resolvedConfig,
                    null,
                    sshCredentialId
                ) as Record<string, any>;
            } catch (overlayError: unknown) {
                // A refusal of the host, like one in the local network of a tenant that may not reach it, says why.
                if (overlayError instanceof ValidationError) {
                    return NextResponse.json({ success: false, message: overlayError.message }, { status: 400 });
                }
                log.warn("Failed to overlay SSH credential", { adapterId, sshCredentialId }, wrapError(overlayError));
                return NextResponse.json(
                    { success: false, message: "Failed to resolve SSH credential profile" },
                    { status: 400 }
                );
            }
        }

        // A customer never logs in with the keys or the agent of the server DBackup runs on.
        try {
            await assertConfigOffHost(adapterId ?? "ssh", resolvedConfig);
        } catch (refusal: unknown) {
            if (refusal instanceof ValidationError) return NextResponse.json({ success: false, message: refusal.message }, { status: 400 });
            throw refusal;
        }

        // Which SSH parameters a config carries is the adapter's own business:
        // SQLite stores mode/host/username where everyone else stores
        // connectionMode/sshHost/sshUsername. Asking the adapter's resolver
        // replaces the hand-rolled field lifting that used to live here.
        const adapter = adapterId ? registry.get(adapterId) : undefined;
        let spec: TransportSpec;
        try {
            spec = resolveTransport(
                { id: adapterId ?? "ssh", transport: (adapter as DatabaseAdapter | undefined)?.transport },
                resolvedConfig,
            );
        } catch (resolveError: unknown) {
            return NextResponse.json(
                { success: false, message: resolveError instanceof Error ? resolveError.message : "Invalid SSH configuration" },
                { status: 400 },
            );
        }

        if (spec.kind !== "ssh") {
            return NextResponse.json(
                { success: false, message: "SSH username is required" },
                { status: 400 },
            );
        }

        const sshHost = spec.ssh.host;
        const sshPort = spec.ssh.port ?? 22;

        // The host the login dials, as the transport read it from the config, checked against the
        // local network of the tenant right before it connects, whichever adapter named it.
        try {
            await assertHostsReachable(ctx.tenantId, [sshHost, hostOf(sshHost)].filter((entry): entry is string => !!entry));
        } catch (refusal: unknown) {
            if (refusal instanceof ValidationError) return NextResponse.json({ success: false, message: refusal.message }, { status: 400 });
            throw refusal;
        }
        // And dialed at the address checked at connect time, see `reach-check.ts`.
        const { policy } = await tenantReach(ctx.tenantId);
        if (policy) spec = { ...spec, ssh: { ...spec.ssh, reach: policy } };

        // Only SQL Server has a backup directory that both the server and the
        // SSH account have to reach. Testing that here used to key off
        // `connectionMode === "ssh"` alone, which is true for every adapter in
        // SSH mode, so a MySQL or PostgreSQL source was told its SQL Server
        // backup path was missing.
        if (adapterId === "mssql") {
            // `backupPath` is the only value from this request body that ends up
            // in a remote command line, so it is checked here rather than trusted
            // `backupPath` is checked here rather than trusted from the body,
            // so an unusable value is answered with a clear message instead of
            // a confusing failure further in. Kept narrow on purpose: only what
            // cannot name a real directory is refused.
            const backupPath = resolvedConfig.backupPath;
            if (backupPath !== undefined && !VALID_BACKUP_PATH.test(String(backupPath))) {
                return NextResponse.json(
                    { success: false, message: "Backup path must be a non-empty path without control characters." },
                    { status: 400 },
                );
            }
        }

        // SQL Server checks its backup directory too, every other adapter only the login.
        const result = adapterId === "mssql"
            ? await testMssqlSsh(resolvedConfig as MSSQLConfig, spec, sshHost, sshPort)
            : await testGenericSsh(spec.ssh, sshHost, sshPort);
        // Written once the test ran, whether the host answered or not, like the test of a connection.
        await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.ADAPTER, {
            action: "ssh_test",
            adapter: adapterId ?? "ssh",
            host: sshHost,
            success: result.success,
        });
        return NextResponse.json(result);
    } catch (error: unknown) {
        if (error instanceof PermissionError) return NextResponse.json({ success: false, message: error.message }, { status: 403 });
        // What the SSH server answers comes back from the tests above. Anything that reaches this
        // point is DBackup's own failure, whose words may name paths or settings, so it stays in the log.
        log.error("SSH test route error", {}, wrapError(error));
        return NextResponse.json({ success: false, message: SSH_TEST_FAILED }, { status: 500 });
    }
}

/** What a test answers. */
interface SshTestResult {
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
