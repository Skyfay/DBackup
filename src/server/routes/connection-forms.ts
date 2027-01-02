import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { withoutBinaryPaths } from "@/lib/adapters/config-resolver";
import { locationBrowseOf } from "@/lib/adapters/location-browse";
import { checkPermissionWithContext, tenantOf, type AuthContext } from "@/lib/auth/access-control";
import { canEditStoredConfig } from "@/lib/auth/adapter-config-access";
import { getManagePermissionForAdapter } from "@/lib/auth/adapter-permissions";
import { assertMayApplySavedLogin, namesSavedLogin } from "@/lib/auth/saved-login-access";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { isStorageRole } from "@/lib/core/storage-roles";
import { logger } from "@/lib/logging/logger";
import { AdapterError, wrapError } from "@/lib/logging/errors";
import { savedLoginRefusal, storedSecretsRefusal } from "@/lib/server/config-backup-target-guard";
import { refusalStatus } from "@/lib/server/permission-refusal";
import { connectionName } from "@/services/adapters/adapter-audit";
import { testConnection } from "@/services/adapters/connection-test";
import { checkFormSnapshot, listFormDatabases } from "@/services/adapters/form-probes";
import { browseLocation } from "@/services/adapters/location-browse-service";
import { auditedProbe } from "@/services/adapters/probe-audit";
import { auditService } from "@/services/audit-service";
import { auditedDatabasesRead } from "@/services/databases/databases-read-audit";
import { apiRoute, refuse } from "../api-route";

registerAdapters();

const log = logger.child({ route: "connection-forms" });

const BY_KIND = "the kind of the connection decides the right, checked in the handler";

/** What a connection form sends to be tried: a config with the host it names, and the saved logins it picked. */
const FormSchema = z.object({
    adapterId: z.string().min(1),
    config: z.record(z.string(), z.unknown()),
    /** The saved connection the form edits. */
    configId: z.string().nullish(),
    primaryCredentialId: z.string().nullish(),
    sshCredentialId: z.string().nullish(),
});
type Form = z.output<typeof FormSchema>;

const FORM_INCOMPLETE = "Missing required fields";

/**
 * A config of a form runs as it came, with the host, the options and the programs it names, so only
 * someone who may change connections of the kind tries one, in one tenant, never All tenants, and a
 * saved login only from someone who may change every connection that signs in with it.
 */
async function checkForm(ctx: AuthContext, form: Form): Promise<Response | null> {
    const permission = getManagePermissionForAdapter(form.adapterId);
    if (!permission) return refuse(400, "Unsupported adapter");
    checkPermissionWithContext(ctx, permission);
    tenantOf(ctx);
    const logins = [form.primaryCredentialId, form.sshCredentialId];
    if (namesSavedLogin(...logins)) await assertMayApplySavedLogin(ctx, form, logins);
    // The logins of the destination of the configuration backup never sign in to a host of the form.
    return savedLoginRefusal(ctx, ...logins);
}

/** The routes of the connection forms, which reach a server before anything is saved. */
export function connectionFormRoutes(app: FastifyInstance): void {
    /**
     * Tries the config of a form. Who may change the saved connection itself gets its secrets filled in
     * and keeps the version the test finds with it.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/test-connection",
        signedIn: BY_KIND,
        body: FormSchema.extend({ storageRole: z.unknown().optional() }),
        invalid: FORM_INCOMPLETE,
        failure: "The connection could not be tested. The log of DBackup has the details.",
        handler: async ({ ctx, body }) => {
            // The secrets of the destination of the configuration backup never go to a host of the form.
            const refused = await checkForm(ctx, body) ?? await storedSecretsRefusal(ctx, body.configId);
            if (refused) return refused;

            const { adapterId, config, primaryCredentialId, sshCredentialId, storageRole } = body;
            const manages = canEditStoredConfig(ctx, adapterId);
            const savedId = body.configId && manages ? body.configId : undefined;
            const outcome = await testConnection({
                adapterId,
                config: manages ? config : withoutBinaryPaths(config),
                storedConfigId: savedId,
                configId: savedId,
                primaryCredentialId,
                sshCredentialId,
                storageRole: isStorageRole(storageRole) ? storageRole : undefined,
            });
            if (!outcome.ok) {
                return outcome.reason === "adapter-missing"
                    ? refuse(404, "Adapter not found")
                    : Response.json({ success: false, message: "This adapter does not support connection testing." });
            }

            // Written once the test ran, whether the server answered or not, naming the saved connection.
            const name = body.configId ? await connectionName(body.configId) : null;
            await auditService.logFor(ctx, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.ADAPTER, {
                action: "connection_test",
                ...(name ? { name } : {}),
                adapter: adapterId,
                success: outcome.result.success === true,
            }, name ? body.configId ?? undefined : undefined);
            return Response.json(outcome.result);
        },
    });

    /** The databases the login of a form sees on its server. */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/access-check",
        signedIn: BY_KIND,
        body: FormSchema,
        invalid: FORM_INCOMPLETE,
        failure: "The databases could not be listed. The log of DBackup has the details.",
        showsAdapterErrors: true,
        handler: async ({ ctx, body }) => {
            const refused = await checkForm(ctx, body) ?? await storedSecretsRefusal(ctx, body.configId);
            if (refused) return refused;
            const read = await listFormDatabases(body, canEditStoredConfig(ctx, body.adapterId));
            if (!read.ok) {
                return read.reason === "adapter-missing"
                    ? refuse(404, "Adapter not found")
                    : Response.json({ success: false, message: "This adapter does not support listing databases." });
            }
            // Written once the read ran, whether the server answered or not, like the test of a connection.
            const databases = await auditedDatabasesRead(ctx, { sourceId: body.configId, adapterId: body.adapterId }, read.list);
            return Response.json({ success: true, databases });
        },
    });

    /**
     * Asks a storage server whether it can produce point-in-time snapshots of a path.
     *
     * The form gates its snapshot toggle on this, and the adapter save path runs the same
     * check again - a UI-only gate would be trivial to bypass through the API, and a backup
     * configured to rely on snapshots must never quietly run without one.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/check-snapshot",
        signedIn: BY_KIND,
        body: FormSchema,
        invalid: FORM_INCOMPLETE,
        failure: "The snapshot check could not be run. The log of DBackup has the details.",
        handler: async ({ ctx, body }) => {
            const refused = await checkForm(ctx, body);
            if (refused) return refused;
            const check = await checkFormSnapshot(body);
            if (!check.ok) {
                return check.reason === "adapter-missing"
                    ? refuse(404, "Adapter not found")
                    : Response.json({ supported: false, message: "This adapter cannot create snapshots." });
            }
            try {
                // Written once the check ran, whether the server answered or not, like the test of a connection.
                return Response.json(await auditedProbe(ctx, "snapshot_check", { adapterId: body.adapterId, config: check.config }, check.run));
            } catch (error: unknown) {
                // The words of the server, like a VSS agent that refused the login, are what the form shows.
                if (error instanceof AdapterError) return Response.json({ supported: false, message: error.message });
                throw error;
            }
        },
    });

    /**
     * Lists the folders one level below `path` of a storage connection that is being added or
     * changed, for picking its folder in the form. It reaches the server with the config and the
     * login of the form, like a connection test, so it needs the right to change storage
     * connections: the saved ones have their own browse route.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/browse-location",
        signedIn: BY_KIND,
        body: z.object({
            adapterId: z.string().min(1).max(64),
            config: z.record(z.string(), z.unknown()),
            configId: z.string().min(1).max(64).optional(),
            primaryCredentialId: z.string().min(1).max(64).nullish(),
            path: z.string().max(4096).refine((value) => !value.includes("\0"), "Invalid path").default(""),
        }),
        invalid: "Invalid request",
        failure: "The folders could not be listed. The log of DBackup has the details.",
        handler: async ({ ctx, body }) => {
            const { adapterId, config, configId, primaryCredentialId, path } = body;
            if (!locationBrowseOf(adapterId)) return refuse(400, "This connection cannot browse its folders.");
            const refused = await checkForm(ctx, body) ?? await storedSecretsRefusal(ctx, configId);
            if (refused) return refused;
            try {
                // The saved secrets of the connection being edited, which only someone who may change it gets.
                // Written once the browse ran, whether the server answered or not, like the test of a connection.
                const entries = await auditedProbe(ctx, "folder_browse", { adapterId, config }, () =>
                    browseLocation({ adapterId, config, storedConfigId: configId, primaryCredentialId, path }));
                return Response.json({ success: true, data: { path, entries } });
            } catch (error: unknown) {
                if (refusalStatus(error)) throw error;
                log.warn("Browsing the folders of a connection failed", { adapterId, path }, wrapError(error));
                return refuse(502, "The folders could not be listed. Check the address and the login of the connection, the log of DBackup has the details.");
            }
        },
    });
}
