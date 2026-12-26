import path from "path";
import prisma from "@/lib/prisma";
import { applyNamingPattern, chainSegment, fileNameParts, patternUsesChain } from "@/lib/templates/naming-template-engine";
import { safeFileName } from "@/lib/templates/naming-pattern";
import fs from "fs/promises";
import { formatBytes } from "@/lib/utils";
import { JobWithRelations, RunnerContext } from "../types";

export interface ResolvedBackupFilename {
    /** The directory of this run, which the archive and its sidecars share with nothing else. */
    tempDir: string;
    tempFile: string;
    fileName: string;
    /**
     * True when the pattern placed the chain segment itself. The upload step prepends it only
     * when this is false, so the position appears exactly once.
     */
    chainInFileName: boolean;
}

/**
 * Resolves the final backup filename and temp path for a job from its naming template. Every
 * backup is a seekable archive, which is a TAR whatever the source, so the extension is fixed
 * rather than derived from an adapter.
 *
 * The file goes into the run's own directory. Two runs can resolve the same name, like two
 * runs of a job on one day with a template that has only the date, and in a shared directory
 * they would write into one file and delete it under each other.
 */
export async function resolveBackupFilename(
    job: JobWithRelations,
    chain: { type: "full" | "incremental"; index: number } | undefined,
    runDir: string
): Promise<ResolvedBackupFilename> {
    const [tzSetting, patternSetting, namingTemplate] = await Promise.all([
        prisma.systemSetting.findUnique({ where: { key: "system.timezone" } }),
        prisma.systemSetting.findUnique({ where: { key: "system.filenamePattern" } }),
        job.namingTemplateId
            ? prisma.namingTemplate.findUnique({ where: { id: job.namingTemplateId } })
            : prisma.namingTemplate.findFirst({ where: { isDefault: true } }),
    ]);
    const timezone = tzSetting?.value || "UTC";
    const pattern = namingTemplate?.pattern ?? patternSetting?.value ?? "{job_name}_yyyy-MM-dd_HH-mm-ss";

    const jobDatabases: string[] = (() => {
        try {
            const parsed = JSON.parse(job.databases || "[]");
            return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
    })();

    const { jobName: sanitizedName, dbName: dbNameRaw } = fileNameParts(job.name, jobDatabases);

    // Only an incremental run has a position to write; for everything else the token resolves
    // to nothing and takes its separator with it.
    const chainValue = chain ? chainSegment(chain.type, chain.index) : "";
    // One part of a path, whatever a pattern saved before the rule holds, so the archive, its
    // sidecars and their cleanup never leave the folder of the run, see `naming-pattern.ts`.
    const resolved = applyNamingPattern(pattern, sanitizedName, dbNameRaw, new Date(), timezone, chainValue);
    const fileName = safeFileName(resolved, sanitizedName) + ".tar";
    const tempFile = path.join(runDir, fileName);
    if (path.dirname(path.resolve(tempFile)) !== path.resolve(runDir)) {
        throw new Error(`The naming template of job ${job.name} does not name a file inside the folder of its run.`);
    }

    return { tempDir: runDir, tempFile, fileName, chainInFileName: patternUsesChain(pattern) };
}

/** Parses Job.databases (a JSON string array) defensively. */
export function parseJobDatabases(databasesJson: string | null | undefined): string[] {
    try {
        const parsed = JSON.parse(databasesJson || "[]");
        return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [];
    } catch {
        return [];
    }
}

/** How long a cancelled run waits for its dump to end, longer than a process gets before it is killed. */
const ABORT_GRACE_MS = 10_000;

/**
 * The dump, or the reason of the abort once the run is cancelled.
 *
 * The abort ends the command of the dump through its host, and the dump then removes its files on
 * the server and settles, which this waits for. A dump that cannot be ended, like an export that
 * runs at a cloud provider, is left behind after `ABORT_GRACE_MS`, so the run ends all the same.
 * A dump that finished after the cancel counts as cancelled as well.
 */
export async function endedByAbort<T>(dump: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    if (!signal) return dump;

    let timer: NodeJS.Timeout | undefined;
    let onAbort = () => {};
    const givenUp = new Promise<never>((_, reject) => {
        onAbort = () => {
            timer = setTimeout(() => reject(signal.reason), ABORT_GRACE_MS);
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
        const result = await Promise.race([dump, givenUp]);
        signal.throwIfAborted();
        return result;
    } catch (error) {
        // The error of an ended command, like "exited with code null", says nothing to the reader.
        throw signal.aborted ? signal.reason : error;
    } finally {
        signal.removeEventListener("abort", onAbort);
        clearTimeout(timer);
    }
}

const WATCH_INTERVAL_MS = 800;

/**
 * Shows how far a running dump has got, by watching its file grow.
 *
 * Adapters write their dump straight to disk and report no byte counts of their own, so the
 * file size is the only live progress there is. `onBytes` hears every new size. Returns the
 * function that stops watching.
 *
 * Only a file that grew is reported. Every report stamps the heartbeat of the run, so a report
 * for a size that stands still would keep a dump that hangs looking alive, and the stuck run check
 * would never end it and free its slot of the queue.
 */
export function watchDumpSize(ctx: RunnerContext, file: string, label: string, onBytes?: (bytes: number) => void): () => void {
    // The pace counts from when the file showed up, within the last tick. An engine that writes on
    // its server first, like SQL Server, creates it here only once the fetch starts, and a pace
    // from the start of the dump would count the whole backup on the server as a slow transfer.
    let appearedAt: number | null = null;
    let lastSize = 0;
    const timer = setInterval(() => {
        fs.stat(file).then((stats) => {
            appearedAt ??= Date.now() - WATCH_INTERVAL_MS;
            if (stats.size === lastSize) return;
            lastSize = stats.size;
            const elapsed = (Date.now() - appearedAt) / 1000;
            const speed = elapsed > 0 ? Math.round(stats.size / elapsed) : 0;
            ctx.updateDetail(`${label}: ${formatBytes(stats.size)} written - ${formatBytes(speed)}/s`);
            onBytes?.(stats.size);
        }, () => { /* not written yet */ });
    }, WATCH_INTERVAL_MS);
    return () => clearInterval(timer);
}
