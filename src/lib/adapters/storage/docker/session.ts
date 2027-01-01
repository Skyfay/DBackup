/**
 * What a prepared group holds open, and how the collection finds it again.
 *
 * Storage adapters are handed a config and nothing else - `downloadDirectory` has no way to
 * receive an object. So the preparation registers itself here and puts its id into the
 * snapshot's `configOverride`, which the runner overlays onto the config the collection
 * reads through. That is what `configOverride` is for, and it is why nothing above this
 * needs to know a connection exists at all.
 *
 * **Lifetime is one group, not one run.** Connected components guarantee a container belongs
 * to exactly one group, so nothing has to be shared across them, and the only thing a
 * run-scoped session would save is a handshake per group - a second or so on a backup that
 * takes minutes. Per-group is bounded, self-cleaning, and has no way to tear down another
 * job's work.
 */

import { randomUUID } from "node:crypto";
import { processState } from "@/lib/core/process-state";
import { connectDocker, type DockerConnection } from "./engine/connect";
import type { StoppedContainer } from "./containers";
import type { DockerEngine } from "./engine/types";

export interface DockerSession {
    readonly id: string;
    readonly engine: DockerEngine;
    /** Helper container holding this group's volumes, as `/vol/<name>`. */
    readonly containerId: string;
    /** Containers this session stopped and therefore has to start again. */
    readonly stoppedContainers: readonly StoppedContainer[];
    readonly volumes: readonly string[];
    /**
     * Files per volume, for the progress denominator. Null when the helper could not be run
     * to count them, in which case the collection reports a count without a total.
     */
    readonly entryCounts: Map<string, number> | null;
}

/** Key the runner overlays onto the config so the collection can find its session. */
export const SESSION_CONFIG_KEY = "__dockerSessionId";

const sessions = processState("docker.sessions", () => new Map<string, DockerSession>());
const connections = processState("docker.connections", () => new Map<string, DockerConnection>());

/**
 * Helper containers this process is currently using.
 *
 * Orphan recovery has to tell a container left by a dead run from one a concurrent job is
 * using right now, and removing the latter would restart that job's containers underneath
 * it. DBackup runs its jobs in one process, so "live" is exactly "in this set" - there is no
 * second process whose containers could be mistaken for leftovers. A run of the scheduler and one
 * started by hand load this module each on their own, so the set is the one of the process.
 */
const liveContainers = processState("docker.liveContainers", () => new Set<string>());

export function isLiveContainer(containerId: string): boolean {
    return liveContainers.has(containerId);
}

export function registerSession(session: Omit<DockerSession, "id">, connection: DockerConnection): DockerSession {
    const registered: DockerSession = { ...session, id: randomUUID() };
    sessions.set(registered.id, registered);
    connections.set(registered.id, connection);
    liveContainers.add(registered.containerId);
    return registered;
}

/**
 * The session a collection is reading through.
 *
 * Absent means the config was not overlaid with a prepared group, which for this adapter can
 * only happen if something called a collection method outside the runner's snapshot scope.
 */
export function sessionFromConfig(config: Record<string, unknown>): DockerSession {
    const id = config[SESSION_CONFIG_KEY];
    const session = typeof id === "string" ? sessions.get(id) : undefined;
    if (!session) {
        throw new Error(
            "No prepared Docker session for this source. A volume can only be read through a helper container, "
            + "which the backup creates before the collection starts."
        );
    }
    return session;
}

/** The session with this id, or undefined once it has been disposed. */
export function getSession(sessionId: string): DockerSession | undefined {
    return sessions.get(sessionId);
}

/** Forgets a session and closes its connection. Safe to call twice. */
export async function disposeSession(sessionId: string): Promise<void> {
    const session = sessions.get(sessionId);
    if (session) liveContainers.delete(session.containerId);
    sessions.delete(sessionId);

    const connection = connections.get(sessionId);
    connections.delete(sessionId);
    await connection?.close().catch(() => { });
}

/**
 * Opens a connection for work that is not part of a prepared group.
 *
 * `onLog` is optional because half the callers are interactive - a connection test, a volume
 * listing - and have no run to write into. A backup passes it, so the one line that matters
 * (which pipe the connection settled on) lands in the history.
 */
export function openConnection(
    config: Record<string, unknown>,
    onLog?: (message: string) => void,
): DockerConnection {
    return connectDocker(config, onLog);
}
