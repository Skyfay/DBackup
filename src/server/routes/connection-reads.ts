import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { registerAdapters } from "@/lib/adapters";
import { checkAnyPermissionWithContext, checkPermissionWithContext, hasPermissionWithContext, tenantOf, type AuthContext } from "@/lib/auth/access-control";
import { getWritePermissionForAdapterType, PERMISSIONS } from "@/lib/auth/permissions";
import { configBackupTargetResponse } from "@/lib/server/config-backup-target-guard";
import { connectionNotFound, seesConnectionType } from "@/lib/server/connection-access";
import { refusalStatus } from "@/lib/server/permission-refusal";
import { connectionName } from "@/services/adapters/adapter-audit";
import { getAdapterType, getSavedConnection } from "@/services/adapters/adapter-list";
import { getAdapterTypes } from "@/services/adapters/adapter-service";
import { getConnectionDetails } from "@/services/adapters/connection-details";
import { getHealthHistory } from "@/services/adapters/health-history";
import { browseSavedFolders, HOST_FOLDER_PICKERS, savedConnectionReachesHost } from "@/services/adapters/location-browse-service";
import { auditedProbe, logProbe } from "@/services/adapters/probe-audit";
import { acceptHostKey, FINGERPRINT_PATTERN, forgetHostKey } from "@/services/adapters/ssh-host-key-accept";
import { listSourceDatabases } from "@/services/databases/database-read-service";
import { auditedDatabasesRead } from "@/services/databases/databases-read-audit";
import { checkFileTargets } from "@/services/restore/file-target-check";
import { providedConnection } from "@/services/sharing/provided";
import { listDockerVolumes, measureDockerVolumes } from "@/services/storage/docker-volume-service";
import { listVersionHistory } from "@/services/system/db-version-service";
import { apiCaller, apiRoute, firstIssue, readBody, refuse } from "../api-route";

registerAdapters();

const BY_KIND = "the kind of the connection decides the right, checked in the handler";

/** A week of checks at one a minute. */
const MAX_HEALTH_CHECKS = 10_080;

const HostKeySchema = z.object({ fingerprint: z.string().regex(FINGERPRINT_PATTERN) });

const RestoreTargetSchema = z.object({
    /** Empty asks only what the caller may do with the connection. */
    databases: z.array(z.object({
        originalName: z.string().max(4096),
        targetName: z.string().max(4096).optional(),
        targetPath: z.string().max(4096).optional(),
    }).refine((entry) => entry.targetName === undefined || entry.targetPath === undefined, "Send either targetName or targetPath, not both.")).max(1000).default([]),
});

/**
 * Who may decide about the pinned SSH host key of a connection: whoever may change connections of
 * its type, in its tenant, and for the destination of the configuration backup a platform admin
 * with a session alone. A missing connection and one the caller may not see answer alike.
 */
async function refuseHostKey(ctx: AuthContext, id: string): Promise<Response | null> {
    const type = await getAdapterType(id);
    if (!seesConnectionType(ctx, type)) return connectionNotFound();
    checkPermissionWithContext(ctx, getWritePermissionForAdapterType(type));
    tenantOf(ctx);
    // A new key for that destination sends the next configuration backup to whoever presents it.
    return configBackupTargetResponse(ctx, { connectionIds: [id] });
}

/** The Docker of the server DBackup runs on only for whoever picks its volumes, see `HOST_FOLDER_PICKERS`. */
async function checkVolumeReader(ctx: AuthContext, id: string): Promise<void> {
    if (await savedConnectionReachesHost(id)) checkAnyPermissionWithContext(ctx, HOST_FOLDER_PICKERS);
}

/** What one saved connection holds and knows: its details, folders, volumes, databases and host key. */
export function connectionReadRoutes(app: FastifyInstance): void {
    /**
     * The details panel of one connection: its jobs and templates, the last passed health
     * check, the mean response time and the version history. The jobs need jobs:read on top.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/details",
        signedIn: BY_KIND,
        failure: "The details of the connection could not be loaded. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id } }) => {
            // Only the type is read first. A connection another tenant shares with this one shows with
            // what this tenant does with it. One the caller may not read answers like a missing one, so
            // the answer never names its kind.
            const [own] = await getAdapterTypes([id]);
            const type = own ?? (ctx.tenantId ? (await providedConnection(id, ctx.tenantId))?.type : undefined);
            if (!seesConnectionType(ctx, type)) return connectionNotFound();
            return Response.json({ success: true, data: await getConnectionDetails(id, { includeUsage: hasPermissionWithContext(ctx, PERMISSIONS.JOBS.READ) }) });
        },
    });

    /** The latest health checks of one connection, with how they went and since when its status holds. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/health-history",
        signedIn: BY_KIND,
        query: z.object({ limit: z.coerce.number().int().catch(100), from: z.coerce.date().optional() }),
        invalid: "Invalid from date",
        failure: "Failed to fetch health data",
        handler: async ({ ctx, params: { id }, query }) => {
            const [type] = await getAdapterTypes([id]);
            if (!seesConnectionType(ctx, type)) return connectionNotFound();
            return Response.json(await getHealthHistory(id, { limit: Math.min(Math.max(query.limit, 1), MAX_HEALTH_CHECKS), from: query.from }));
        },
    });

    /** The versions the server of a database connection ran, newest first. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/version-history",
        requires: PERMISSIONS.SOURCES.VIEW,
        query: z.object({ limit: z.coerce.number().int().catch(100) }),
        failure: "Failed to load version history",
        handler: async ({ params, query }) => {
            const history = await listVersionHistory(params.id, query.limit);
            return Response.json({
                success: true,
                history: history.map(({ id, previousVersion, newVersion, edition, detectedAt }) => ({ id, previousVersion, newVersion, edition, detectedAt: detectedAt.toISOString() })),
            });
        },
    });

    /** The databases on the server of a saved connection, none for an adapter that cannot list them. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/databases",
        requires: PERMISSIONS.SOURCES.VIEW,
        failure: "The databases could not be listed. The log of DBackup has the details.",
        showsAdapterErrors: true,
        handler: async ({ ctx, params }) => {
            const source = await getSavedConnection(params.id, "database");
            if (!source) return refuse(404, "Database source not found");
            // Written once the read ran, whether the server answered or not, like the test of a connection.
            const databases = await auditedDatabasesRead(ctx, { sourceId: source.id, adapterId: source.adapterId }, () => listSourceDatabases(source));
            return Response.json({ success: true, databases });
        },
    });

    /**
     * Lists the folders one level below `?path=` in the root of a saved storage connection, for the
     * folder tree of the job form. Scoped to that root, never the host filesystem, which is why it
     * takes the right that governs viewing and using saved storage connections rather than
     * `settings:read` (arbitrary host-disk and SSH browsing). A connection that reaches the server
     * DBackup runs on, like a Local Filesystem, lists folders of that server, so it also takes the
     * right to pick them, in a job or a restore, see `HOST_FOLDER_PICKERS`.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/browse",
        requires: PERMISSIONS.DESTINATIONS.READ,
        query: z.object({ path: z.string().default("") }),
        failure: "The folders could not be listed. The log of DBackup has the details.",
        showsAdapterErrors: true,
        handler: async ({ ctx, params, query: { path } }) => {
            const source = await getSavedConnection(params.id, "storage");
            if (!source) return refuse(404, "Storage adapter not found");
            if (await savedConnectionReachesHost(source.id)) checkAnyPermissionWithContext(ctx, HOST_FOLDER_PICKERS);
            // Written once the browse ran, whether the server answered or not, like the browse of a form.
            const entries = await auditedProbe(ctx, "folder_browse", { adapterId: source.adapterId, record: { id: source.id, name: source.name } }, () => browseSavedFolders(source, path));
            return Response.json({ success: true, supported: !!entries, data: { path, entries: entries ?? [] } });
        },
    });

    /**
     * The volumes of a Docker connection with the containers that mount them, for the volume picker
     * of the job form. The same read as `browse` gives, in more depth, so it takes the same right.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/volumes",
        requires: PERMISSIONS.DESTINATIONS.READ,
        gone: "Docker connection not found",
        failure: "The Docker volumes could not be listed. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id } }) => {
            await checkVolumeReader(ctx, id);
            // Written once the daemon was asked, whether it answered or not. A connection that is not found writes nothing.
            const target = { adapterId: "docker-volume", record: { id, name: await connectionName(id) } };
            return Response.json({ success: true, data: { volumes: await auditedProbe(ctx, "volume_list", target, () => listDockerVolumes(id)) } });
        },
    });

    /** The bytes each volume of a Docker connection holds, asked apart from the list because the daemon takes long to measure them. */
    apiRoute(app, {
        method: "GET",
        url: "/api/adapters/:id/volumes/sizes",
        requires: PERMISSIONS.DESTINATIONS.READ,
        gone: "Docker connection not found",
        failure: "The Docker volumes could not be measured. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id } }) => {
            await checkVolumeReader(ctx, id);
            const target = { adapterId: "docker-volume", record: { id, name: await connectionName(id) } };
            return Response.json({ success: true, data: { sizes: await auditedProbe(ctx, "volume_sizes", target, () => measureDockerVolumes(id)) } });
        },
    });

    /**
     * Where a restore into a SQLite or Firebird connection would write, for the restore page: what the
     * caller may do with its files, and for each database what lies at its target. Answers by the same
     * rules as the restore, so a target the caller may not write says only that. Written into the audit
     * log as `target_check` once it looked at the server.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/:id/restore-target",
        readsBody: RestoreTargetSchema,
        requires: PERMISSIONS.STORAGE.RESTORE,
        failure: "The path could not be checked. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, request }) => {
            checkPermissionWithContext(ctx, PERMISSIONS.SOURCES.VIEW);
            const { body, refused } = await readBody(request, RestoreTargetSchema, firstIssue);
            if (refused) return refused;
            const target = async () => ({ record: { id, name: await connectionName(id) } });
            try {
                const { looked, ...data } = await checkFileTargets(id, body.databases.map((entry) => ({ originalName: entry.originalName, name: entry.targetName, path: entry.targetPath })), ctx);
                if (looked) await logProbe(ctx, "target_check", await target(), true);
                return Response.json({ success: true, data });
            } catch (error: unknown) {
                if (!refusalStatus(error)) await target().then((record) => logProbe(ctx, "target_check", record, false)).catch(() => {});
                throw error;
            }
        },
    });

    /**
     * Trusts the host key the SSH server of the connection presents now, when its fingerprint is the
     * one in the body, the one the caller was shown. DBackup logs in once to read the key.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/adapters/:id/ssh-host-key",
        readsBody: HostKeySchema,
        signedIn: BY_KIND,
        failure: "The key could not be trusted. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id }, request }) => {
            const refusal = await refuseHostKey(ctx, id);
            if (refusal) return refusal;
            const { body, refused } = await readBody(request, HostKeySchema, "Send the fingerprint of the key to trust, like SHA256:...");
            if (refused) return refused;
            const { fingerprint, previous } = await acceptHostKey(id, body.fingerprint, { userId: ctx.userId, apiKeyId: apiCaller(ctx).apiKeyId });
            return Response.json({ success: true, data: { fingerprint, previous } });
        },
    });

    /** Forgets the pinned host key of the connection. Its next successful login pins the key it sees. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/adapters/:id/ssh-host-key",
        signedIn: BY_KIND,
        failure: "The key could not be forgotten. The log of DBackup has the details.",
        handler: async ({ ctx, params: { id } }) => {
            const refusal = await refuseHostKey(ctx, id);
            if (refusal) return refusal;
            const { previous } = await forgetHostKey(id, { userId: ctx.userId, apiKeyId: apiCaller(ctx).apiKeyId });
            return Response.json({ success: true, data: { previous } });
        },
    });
}
