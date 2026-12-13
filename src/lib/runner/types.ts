import type { ChainPlan } from "@/services/backup/chain-planner";
import { DatabaseAdapter, StorageAdapter, SnapshotHandle } from "@/lib/core/interfaces";
import { Job, AdapterConfig, Execution, JobDestination, JobSource, NotificationTemplate, NotificationTemplateChannel, JobNotificationTemplate } from "@prisma/client";
import { LogEntry, LogLevel, LogType, PipelineStage } from "@/lib/core/logs";
import { RetentionConfiguration } from "@/lib/core/retention";
import type { RunFollower } from "@/lib/execution/follower-runs";

export type JobDestinationWithConfig = JobDestination & {
    config: AdapterConfig;
};

export type JobSourceWithConfig = JobSource & {
    config: AdapterConfig;
};

export type NotificationTemplateChannelWithConfig = NotificationTemplateChannel & {
    config: AdapterConfig;
};

export type NotificationTemplateWithChannels = NotificationTemplate & {
    channels: NotificationTemplateChannelWithConfig[];
};

export type JobNotificationTemplateWithTemplate = JobNotificationTemplate & {
    template: NotificationTemplateWithChannels;
};

export type JobWithRelations = Job & {
    source: AdapterConfig | null;
    destinations: JobDestinationWithConfig[];
    sources: JobSourceWithConfig[];
    notifications: AdapterConfig[];
    notificationTemplates: JobNotificationTemplateWithTemplate[];
};

export interface DestinationContext {
    configId: string;
    configName: string;
    adapter: StorageAdapter;
    config: Record<string, unknown>; // decrypted adapter config
    retention: RetentionConfiguration;
    retentionPolicyName?: string;
    retentionPolicySource?: 'template' | 'default' | 'legacy' | 'none';
    priority: number;
    adapterId: string;
    /** Connected only now and then, so the run leaves it out while it does not answer. */
    airGapped?: boolean;
    /**
     * Why the run writes nothing to it, set before the upload: a destination of another tenant
     * that no longer shares it, or one that takes only encrypted backups from a job without a key.
     * It counts as a failed upload.
     */
    refusal?: string;
    /**
     * The tenant of the run, when another tenant shares the destination with it. The upload asks
     * again right before it, since the share may end while the dump runs.
     */
    customer?: string;
    uploadResult?: {
        success: boolean;
        path?: string;
        error?: string;
        /** Left out as an air-gapped destination that was not connected, which is no failure. */
        skipped?: boolean;
    };
}

/** A resolved directory-backup source (JobSource), ready for the combined dump step to read from. */
export interface DirectorySourceContext {
    jobSourceId: string;
    configId: string;
    configName: string;
    /** The tenant of the connection, whose local network setting a config of a snapshot follows. */
    tenantId?: string;
    adapter: StorageAdapter;
    config: Record<string, unknown>; // decrypted adapter config
    remotePath: string;
    excludePatterns: string[];
    priority: number;
    /**
     * Whether the adapter may stop whatever holds this source open while it is read.
     *
     * Set per job source. Undefined means yes: a consistent backup with a short interruption
     * is what someone asking for one expects, and only an adapter that stops anything at all
     * consults it.
     */
    stopContainers?: boolean;
}

/** One destination of the upload step while a run is live. */
export interface UploadState {
    configId: string;
    name: string;
    adapterId: string;
    state: "waiting" | "uploading" | "done" | "failed" | "skipped";
    /** Bytes sent so far, null while the size of the archive is not known. */
    bytes: number | null;
    total: number | null;
    error: string | null;
    startedAt: string | null;
    endedAt: string | null;
}

/**
 * One database of the dump step. Kept in the metadata of the run, so its page shows how far a
 * dump has got, and the next run of the job can tell how far along it is against this size.
 */
export interface DumpState {
    name: string;
    state: "waiting" | "dumping" | "done" | "failed";
    /** Bytes written so far, and the size of the dump once it is done. */
    bytes: number | null;
    startedAt: string | null;
    endedAt: string | null;
    /**
     * The fetch of a dump the engine wrote on its server first, like a SQL Server .bak, with the
     * size it has there. While it is set, `bytes` counts what has arrived of `total`.
     */
    transfer?: { total: number; startedAt: string } | null;
}

export interface RunnerContext {
    jobId: string;
    job?: JobWithRelations;
    execution?: Execution;

    logs: LogEntry[];
    // Extended log function, simplified version compatible with old signature (msg: string)
    log: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void;
    updateProgress: (percent: number, stage?: string) => void;

    // New structured stage API
    setStage: (stage: PipelineStage) => void;
    updateDetail: (detail: string) => void;
    updateStageProgress: (internalPercent: number) => void;
    /** Where the upload stands at each destination, kept in the live metadata for the page of the run. */
    setUploads?: (uploads: UploadState[]) => void;
    /** Where the dump stands for each database, kept in the metadata like the uploads. */
    setDumps?: (dumps: DumpState[]) => void;
    /** The run in the History of a customer that follows this one, see `src/lib/execution/follower-runs.ts`. */
    follower?: RunFollower;

    /** The optional database source. Each of its databases becomes one archive entry. */
    sourceAdapter?: DatabaseAdapter;
    /** Directory sources. An empty array for every job that backs up databases only. */
    sources: DirectorySourceContext[];
    /**
     * Snapshots created for this run, released in `stepCleanup` - which the runner calls
     * from its `finally`, so they go on success, failure and cancellation alike.
     */
    shadowCopies?: {
        configId: string;
        configName: string;
        adapter: StorageAdapter;
        config: Record<string, unknown>;
        handle: SnapshotHandle;
        /**
         * Set once a release has actually succeeded, so `stepCleanup` skips it.
         *
         * The collection releases each group as soon as it is done rather than waiting for
         * the end of the run. A release that failed stays unset on purpose, so cleanup gets
         * a second attempt at it.
         */
        released?: boolean;
    }[];
    destinations: DestinationContext[];

    // File paths
    /**
     * Directory of this run's own files: the archive, its index and its metadata. Made per run,
     * so two runs never share a file, and removed as a whole by the cleanup.
     */
    runDir?: string;
    tempFile?: string;
    /**
     * Local path of the seekable archive's index sidecar, set by the dump step for every
     * backup. Uploaded next to the backup file so browsing and file-level restore never have
     * to download the archive itself.
     */
    indexFile?: string;
    /**
     * SHA-256 and MD5 of the archive at `tempFile`, taken while it was written. The upload uses
     * them instead of reading the archive once more, see `createArchive`.
     */
    archiveChecksums?: { sha256: string; md5: string };
    /**
     * Incremental chain decision for this run, set only for jobs with directory sources.
     * Determines the remote directory and the archive's `full-`/`inc-` prefix, and is
     * recorded on the Execution so retention can reason about chains.
     */
    chain?: ChainPlan;
    /**
     * True when the job's naming template placed the chain position in the filename via the
     * {chain} token. The upload step then skips its own prefix, so the position appears once
     * and where the user put it.
     */
    chainInFileName?: boolean;
    finalRemotePath?: string;

    // Result Data
    dumpSize?: number;
    metadata?: any;

    status: "Success" | "Failed" | "Running" | "Partial" | "Cancelled";
    startedAt: Date;

    // Cancellation support
    abortSignal?: AbortSignal;

    // Trigger information
    triggerInfo?: {
        type: string;
        label: string;
    };

    // Auto-lock: if true the backup will be written with locked=true in .meta.json
    lock?: boolean;

    /**
     * The databases this run backs up alone, of the ones the job would. Set for a backup a customer
     * starts of one database of a shared server. The run leaves the folders of the job out, and its
     * backup carries the list in `.meta.json`, so retention judges it apart from the whole backups.
     */
    onlyDatabases?: string[];
}
