import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { hasSshMode } from "@/lib/adapters/ssh-mode";
import { checkPermissionWithContext, tenantOf } from "@/lib/auth/access-control";
import { assertMayReadFormConfig } from "@/lib/auth/form-config-access";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { assertMayApplySavedLogin } from "@/lib/auth/saved-login-access";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { savedLoginRefusal } from "@/lib/server/config-backup-target-guard";
import { testSshLogin } from "@/services/adapters/ssh-test";
import { auditService } from "@/services/audit-service";
import { apiRoute, refuse } from "../api-route";

registerAdapters();

/** The SSH login of a connection form. In a file of its own, where a lint guard sees that the mode of the config is set before its login is checked. */
export function sshTestRoutes(app: FastifyInstance): void {
    /**
     * Logs in over SSH with the config of a form, and for SQL Server looks at its backup folder too. It
     * opens SSH to any host with the login it names and for SQL Server writes a probe file there, so it
     * is for someone who may change connections of its kind, `sources:write` for SSH without an adapter.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/test-ssh",
        signedIn: "the kind of the connection decides the right, checked in the handler",
        body: z.object({ adapterId: z.string().nullish(), config: z.record(z.string(), z.unknown()).nullish(), configId: z.string().nullish(), sshCredentialId: z.string().nullish() }),
        failure: "The SSH login could not be tested. The log of DBackup has the details.",
        handler: async ({ ctx, body }) => {
            const { configId, sshCredentialId } = body;
            const adapterId = body.adapterId || undefined;
            if (adapterId) {
                assertMayReadFormConfig(ctx, adapterId);
                // An adapter without an SSH mode never logs in over SSH, whatever SSH fields its form sends.
                if (!hasSshMode(adapterId)) return refuse(400, "This kind of connection has no SSH mode.");
            } else {
                checkPermissionWithContext(ctx, PERMISSIONS.SOURCES.WRITE);
                tenantOf(ctx);
            }
            if (!body.config) return refuse(400, "Missing config");
            // The test always dials over SSH, whatever mode the form names, so every check below sees
            // that config. A form in direct mode would otherwise keep the SSH host out of the check of
            // the saved login and still have the login sent there.
            const config = { ...body.config, connectionMode: "ssh" };
            if (adapterId && sshCredentialId) {
                await assertMayApplySavedLogin(ctx, { adapterId, config, configId }, [sshCredentialId]);
                // The logins of the destination of the configuration backup never sign in to a host of the form.
                const locked = await savedLoginRefusal(ctx, sshCredentialId);
                if (locked) return locked;
            }

            const { host, ...result } = await testSshLogin({ adapterId, config, sshCredentialId, tenantId: ctx.tenantId });
            // Written once the test ran, whether the host answered or not, like the test of a connection.
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.ADAPTER, { action: "ssh_test", adapter: adapterId ?? "ssh", host, success: result.success });
            return Response.json(result);
        },
    });
}
