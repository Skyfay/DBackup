import { RunnerContext, type DumpState, type UploadState } from "@/lib/runner/types";
import { stepInitialize } from "@/lib/runner/steps/01-initialize";
import { stepExecuteDump } from "@/lib/runner/steps/02-dump";
import { stepUpload } from "@/lib/runner/steps/03-upload";
import { stepRetention } from "@/lib/runner/steps/05-retention";
import { stepCleanup, stepFinalize } from "@/lib/runner/steps/04-completion";
import prisma from "@/lib/prisma";
import { processQueue } from "@/lib/execution/queue-manager";
import { beginExecutionStart, isRunHoldActive } from "@/lib/server/database-maintenance";
import { LogEntry, LogLevel, LogType, PipelineStage, PIPELINE_STAGES, stageProgress } from "@/lib/core/logs";
import { logger } from "@/lib/logging/logger";
import { NotFoundError, wrapError } from "@/lib/logging/errors";
import { registerExecution, unregisterExecution } from "@/lib/execution/abort";
import { createLogFlusher } from "@/lib/execution/log-flusher";
import { formatDuration } from "@/lib/utils";
import { customerBackupFollower } from "@/services/tenant/shared-backup-runs";

const log = logger.child({ module: "Runner" });

export interface TriggerInfo {
    type: "Manual" | "Scheduler" | "Api";
    label: string;
}

export interface RunJobOptions {
    lock?: boolean;
    /**
     * Backs up only these databases of the job's source, like a backup a customer starts of one
     * database of a shared server. The job itself stays as it is, and the run leaves its folders out.
     */
    databases?: string[];
    /** The id of the run, for a caller that records a run following it first. */
    executionId?: string;
}

/** The databases a run is limited to, from the metadata it was queued with, undefined for a whole run. */
export function onlyDatabasesOf(metadata: Record<string, unknown>): string[] | undefined {
    const value = metadata.onlyDatabases;
    if (!Array.isArray(value)) return undefined;
    const names = value.filter((name): name is string => typeof name === "string" && name.length > 0);
    return names.length > 0 ? [...new Set(names)] : undefined;
}

/**
 * Entry point for scheduling/running a job.
 * It now enqueues the job instead of running immediately.
 */
export async function runJob(jobId: string, triggerInfo?: TriggerInfo, options?: RunJobOptions) {
    log.info("Enqueuing job", { jobId, triggerType: triggerInfo?.type, lock: options?.lock, databases: options?.databases?.length });
    const onlyDatabases = onlyDatabasesOf({ onlyDatabases: options?.databases });

    // The run would be created in the tenant of the caller whatever job it names, so the job is
    // read through the tenant filter first. One of another tenant reads like one that does not exist.
    const job = await prisma.job.findFirst({ where: { id: jobId }, select: { id: true } });
    if (!job) throw new NotFoundError("Job", jobId);

    try {
        const initialLog: LogEntry = {
            timestamp: new Date().toISOString(),
            level: "info",
            type: "general",
            message: "Job queued",
            stage: "Queued"
        };

        const execution = await prisma.execution.create({
            data: {
                ...(options?.executionId ? { id: options.executionId } : {}),
                jobId: jobId,
                status: "Pending",
                logs: JSON.stringify([initialLog]),
                metadata: JSON.stringify({ progress: 0, stage: "Queued", ...(options?.lock ? { lock: true } : {}), ...(onlyDatabases ? { onlyDatabases } : {}) }),
                triggerType: triggerInfo?.type ?? null,
                triggerLabel: triggerInfo?.label ?? null,
            }
        });

        // Trigger queue processing
        // We don't await this because we want to return the execution ID immediately to the UI
        processQueue().catch((e) => log.error("Queue trigger failed", {}, wrapError(e)));

        return { success: true, executionId: execution.id, message: "Job queued successfully" };

    } catch (error) {
        const wrapped = wrapError(error);
        log.error("Failed to enqueue job", { jobId }, wrapped);
        throw wrapped;
    }
}

/**
 * The actual execution logic (called by the Queue Manager).
 */
export async function performExecution(executionId: string, jobId: string) {
    const jobLog = logger.child({ module: "Runner", jobId, executionId });
    jobLog.info("Starting execution");

    // Atomically claim the execution: transition Pending → Running only if it is
    // still Pending. When two jobs are scheduled at the same cron minute, two
    // concurrent processQueue() calls can both "see" the same Pending execution
    // before either has updated it. The updateMany condition ensures only one
    // caller proceeds; the other sees count=0 and bails out.
    // The queue may already have selected this job when maintenance starts.
    if (isRunHoldActive()) return;
    const release = beginExecutionStart();
    if (!release) return;
    const claimed = await (async () => {
        try {
            return await prisma.execution.updateMany({
                where: { id: executionId, status: "Pending" },
                data: { status: "Running", startedAt: new Date() }
            });
        } finally { release(); }
    })();

    if (claimed.count === 0) {
        jobLog.warn("Execution already claimed by a concurrent call - skipping duplicate run");
        return;
    }

    // Set up cancellation
    const abortController = registerExecution(executionId);

    // Fetch full execution data (including job relation) after claiming
    const initialExe = await prisma.execution.findUnique({
        where: { id: executionId },
        include: { job: true }
    });

    if (!initialExe) {
        jobLog.error("Execution record not found after claiming", { executionId });
        unregisterExecution(executionId);
        return;
    }

    // Read before the flush loop overwrites it with live progress.
    const initialMetadataParsed: Record<string, unknown> = initialExe.metadata
        ? JSON.parse(initialExe.metadata)
        : {};
    const onlyDatabases = onlyDatabasesOf(initialMetadataParsed);

    // A backup a customer started of a database of a shared server has a run in the customer's
    // History that follows this one. It is only ever a run of single databases.
    const follower = onlyDatabases
        ? await customerBackupFollower(executionId).catch((error: unknown) => {
            jobLog.error("Reading the run that follows this one failed", {}, wrapError(error));
            return null;
        })
        : null;
    follower?.start();

    let currentProgress = 0;
    let currentStage = "Initializing";
    let currentDetail = "";
    // Where the upload stands at each destination, set by the upload step.
    let currentUploads: UploadState[] | null = null;
    // Where the dump stands for each database, set by the dump step.
    let currentDumps: DumpState[] | null = null;
    const stageStartTimes = new Map<string, number>();

    // Declare ctx early
    let ctx = {
        execution: initialExe!,
        job: initialExe!.job!,
        destinations: [],
        /* v8 ignore start */
        log: (msg: string, level: LogLevel = 'info', type: LogType = 'general', details?: string) => {
             const entry: LogEntry = {
                 timestamp: new Date().toISOString(),
                 level,
                 type,
                 message: msg,
                 details,
                 stage: currentStage
             };
             logs.push(entry);
        },
        updateProgress: async (p: number, s?: string) => {
            if (s) currentStage = s;
            currentProgress = p;
        },
        /* v8 ignore next 3 */
        setStage: (_stage: PipelineStage) => {},
        updateDetail: (_detail: string) => {},
        updateStageProgress: (_percent: number) => {},
        /* v8 ignore end */
    } as unknown as RunnerContext;

    // Parse logs and normalize to LogEntry[]
    const rawLogs: (string | LogEntry)[] = initialExe?.logs ? JSON.parse(initialExe.logs) : [];
    const logs: LogEntry[] = rawLogs.map(l => {
        if (typeof l === 'string') {
             const parts = l.split(": ");
             return {
                 timestamp: parts[0]?.length > 10 ? parts[0] : new Date().toISOString(),
                 level: "info",
                 type: "general",
                 message: parts.slice(1).join(": ") || l,
                 stage: "Legacy Log"
             };
        }
        return l;
    });

    const flusher = createLogFlusher({
        executionId,
        getLogs: () => logs,
        getMetadata: () => ({
            progress: currentProgress,
            stage: currentStage,
            detail: currentDetail,
            ...(currentDumps ? { dumps: currentDumps } : {}),
            ...(currentUploads ? { uploads: currentUploads } : {}),
        }),
    });

    const logEntry = (message: string, level: LogLevel = 'info', type: LogType = 'general', details?: string) => {
        const entry: LogEntry = {
            timestamp: new Date().toISOString(),
            level,
            type,
            message,
            stage: currentStage, // Uses the closure variable 'currentStage'
            details
        };

        jobLog.debug(message, { stage: currentStage, level });
        logs.push(entry);

        flusher.schedule();
    };

    const updateProgress = (percent: number, stage?: string) => {
        currentProgress = percent;
        if (stage) currentStage = stage;
        currentDetail = ""; // Clear detail on legacy updateProgress calls
        if (ctx) ctx.metadata = { ...ctx.metadata, progress: currentProgress, stage: currentStage };
        flusher.schedule();
    };

    /** Set the active pipeline stage. Automatically logs stage transition with duration. */
    const setStage = (stage: PipelineStage) => {
        // Finalize previous stage with duration
        const prevStart = stageStartTimes.get(currentStage);
        if (prevStart && currentStage !== stage) {
            const durationMs = Date.now() - prevStart;
            // The status is already Failed or Cancelled when the finalize step
            // moves on to notifications, so the stage that threw must not be
            // closed with a green "completed" line under its own error.
            const outcome = ctx?.status === "Failed"
                ? { level: "error" as const, word: "failed" }
                : ctx?.status === "Cancelled"
                    ? { level: "warning" as const, word: "aborted" }
                    : { level: "success" as const, word: "completed" };
            const entry: LogEntry = {
                timestamp: new Date().toISOString(),
                level: outcome.level,
                type: "general",
                message: `${currentStage} ${outcome.word} (${formatDuration(durationMs)})`,
                stage: currentStage,
                durationMs,
            };
            logs.push(entry);
        }

        currentStage = stage;
        currentDetail = "";
        stageStartTimes.set(stage, Date.now());
        currentProgress = stageProgress(stage, 0);
        if (ctx) ctx.metadata = { ...ctx.metadata, progress: currentProgress, stage: currentStage, detail: currentDetail };
        flusher.schedule();
        follower?.stage(stage);
    };

    /** Update the live detail text without changing the stage (e.g. "125.5 MB dumped...") */
    const updateDetail = (detail: string) => {
        currentDetail = detail;
        if (ctx) ctx.metadata = { ...ctx.metadata, detail: currentDetail };
        flusher.schedule();
    };

    /** Update internal progress within the current stage (0–100) → maps to global progress */
    const updateStageProgress = (internalPercent: number) => {
        currentProgress = stageProgress(currentStage as PipelineStage, internalPercent);
        if (ctx) ctx.metadata = { ...ctx.metadata, progress: currentProgress };
        flusher.schedule();
    };

    // Read lock option stored in the initial metadata at enqueue time.
    const lockBackup = initialMetadataParsed.lock === true;

    // Create Context
    // We cast initialExe to any because Prisma types might mismatch RunnerContext expectation slightly,
    // but stepInitialize usually overwrites/fixes it.
    ctx = {
        jobId,
        logs,
        log: logEntry,
        updateProgress,
        setStage,
        updateDetail,
        updateStageProgress,
        // Both also go into the metadata the run ends with, which keeps the time of every copy
        // and the size of every dump for the page of the run and for the next run of the job.
        setUploads: (uploads: UploadState[]) => {
            currentUploads = uploads;
            ctx.metadata = { ...ctx.metadata, uploads };
            flusher.schedule();
        },
        setDumps: (dumps: DumpState[]) => {
            currentDumps = dumps;
            ctx.metadata = { ...ctx.metadata, dumps };
            flusher.schedule();
        },
        status: "Running",
        startedAt: new Date(),
        execution: initialExe as any,
        destinations: [],
        sources: [],
        abortSignal: abortController.signal,
        triggerInfo: initialExe.triggerType ? {
            type: initialExe.triggerType,
            label: initialExe.triggerLabel ?? "Unknown",
        } : undefined,
        lock: lockBackup,
        onlyDatabases,
        ...(follower ? { follower } : {}),
        // Kept in the metadata the run ends with, so its page tells it backed up these alone.
        ...(onlyDatabases ? { metadata: { onlyDatabases } } : {}),
    };

    // Helper: throw if cancellation was requested
    const checkCancelled = () => {
        if (abortController.signal.aborted) {
            throw new Error("Execution was cancelled by user");
        }
    };

    try {
        logEntry("Taking job from queue...");

        // 1. Initialize (Loads Job Data, Adapters)
        // This will update ctx.job and refresh ctx.execution
        setStage(PIPELINE_STAGES.INITIALIZING);
        await stepInitialize(ctx);
        checkCancelled();

        // 2. Dump. The stage is set inside stepExecuteDump, which knows whether it is
        // dumping databases, collecting files, or both - so a file-only backup no longer
        // reports "Dumping Databases".
        await stepExecuteDump(ctx);
        checkCancelled();

        // 3. Upload (stepUpload sets PROCESSING / UPLOADING / VERIFYING stages internally)
        await stepUpload(ctx);
        checkCancelled();

        // 4. Retention
        setStage(PIPELINE_STAGES.RETENTION);
        await stepRetention(ctx);

        setStage(PIPELINE_STAGES.COMPLETED);
        // Upload step may have set status to "Partial" - preserve it
        if (ctx.status === "Running") {
            ctx.status = "Success";
        }
        logEntry(ctx.status === "Partial" ? "Job completed with partial success" : "Job completed successfully");

        // Final flush
        await flusher.flush();

    } catch (error) {
        const wrapped = wrapError(error);
        // Distinguish cancellation from real failures
        if (abortController.signal.aborted) {
            ctx.status = "Cancelled";
            logEntry("Execution was cancelled by user", "warning");
            jobLog.info("Execution cancelled by user");
        } else {
            ctx.status = "Failed";
            // Error level, not an "ERROR:" prefix on an info line. The prefix
            // was doing the level's job, which left the run's own failure
            // rendered as ordinary output.
            logEntry(wrapped.message, "error");
            jobLog.error("Execution failed", {}, wrapped);
        }
        await flusher.flush();
    } finally {
        // Remove from running executions map
        unregisterExecution(executionId);

        // No deferred write may outlive the run: stepFinalize writes the final status below,
        // and a flush landing after it would overwrite that row with pre-completion progress.
        flusher.dispose();

        // 4. Cleanup & Final Update (sets EndTime, Status in DB)
        await stepCleanup(ctx);
        await stepFinalize(ctx);

        // TRIGGER NEXT JOB
        processQueue().catch((e) => log.error("Post-job queue trigger failed", {}, wrapError(e)));
    }
}
