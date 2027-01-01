import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { LogEntry } from "@/lib/core/logs";
import path from "path";
import { randomUUID } from "crypto";
import { logger } from "@/lib/logging/logger";
import { ValidationError, wrapError } from "@/lib/logging/errors";
import { excludePatternsProblem } from "@/lib/exclude-pattern-rules";
import { registerAdapters } from "@/lib/adapters";
import type { RestoreInput } from "./types";
import { preflightRestore } from "./preflight";
import { runRestorePipeline } from "./pipeline";
import type { ProviderRun } from "./run-logs";
import { providerRunData, recordRefusedRestore } from "./refused-restore";
import { assertCustomerDatabasesConfirmed } from "./customer-databases";
import { assertDatabaseTarget, normalizeDatabaseMapping } from "./database-mapping";
import { assertIsRestoreTarget, mappingOfPlan, planFileTargets } from "./file-target-plan";
import { shownTarget } from "./file-targets";
import { assertNoDatabaseMaintenance } from "@/lib/server/database-maintenance";
import { runAsSystem } from "@/lib/tenant/context";
import { assertRestoreTargetsAllowed, CUSTOMER_RESTORE_CALLER, type RestoreCaller } from "./restore-targets";
import { holdSharedRestore } from "./shared-restores-active";

const svcLog = logger.child({ service: "RestoreService" });

// Ensure adapters are loaded at module init
registerAdapters();

export type { RestoreInput };

/**
 * Facade for the restore subsystem. Implementation lives under `src/services/restore/`:
 *   - types.ts          → RestoreInput
 *   - preflight.ts      → permission probe + version compatibility checks
 *   - smart-recovery.ts → encryption-key matching across profiles
 *   - pipeline.ts       → background download → decrypt → decompress → restore pipeline
 */
export class RestoreService {
    /**
     * Starts a restore for the caller, who decides whether it may write into what the configuration
     * backup goes through, see `assertRestoreTargetsAllowed`.
     */
    async restore(rawInput: RestoreInput, caller: RestoreCaller) {
        return this.start(rawInput, caller);
    }

    /**
     * Restores a database given to a customer on a shared server of another tenant, which the
     * caller checked. The run belongs to the customer, so it shows in their history. The backup,
     * its destination, its key and the server belong to the tenant of the server, so the restore
     * reads them for every tenant, with nothing but the ids the caller fixed. With
     * `input.shared.provider` the tenant of the server gets a run of the same restore with the whole
     * log in its own History. Until the run ended, nobody gives the database to another tenant,
     * takes it back or moves it, see `shared-restores-active.ts`.
     */
    async restoreShared(input: RestoreInput, customerTenantId: string) {
        // The customer is the caller's word, never the request's, and the restore checks it still
        // holds the database right before it writes.
        const shared = input.shared ? { ...input.shared, tenantId: customerTenantId } : undefined;
        const release = shared && input.targetSourceId
            ? holdSharedRestore({ sourceId: input.targetSourceId, databaseName: shared.databaseName, tenantId: customerTenantId })
            : () => {};
        try {
            return await runAsSystem(() => this.start({ ...input, ...(shared ? { shared } : {}) }, CUSTOMER_RESTORE_CALLER, customerTenantId, release));
        } catch (error: unknown) {
            release();
            throw error;
        }
    }

    /** `onEnd` is called once the run ended, a start that throws leaves it to the caller. */
    private async start(rawInput: RestoreInput, caller: RestoreCaller, runTenantId?: string, onEnd?: () => void) {
        // One mapping shape from here on, so the preflight checks the same databases the
        // pipeline then restores.
        // The caller goes along for the files of the directory sources, see `restoredFileRefusal`,
        // only its rights, never a request's word for them.
        const writer: RestoreCaller = {
            isPlatformAdmin: caller.isPlatformAdmin,
            authMethod: caller.authMethod,
            tenantId: caller.tenantId,
            allTenants: caller.allTenants,
            permissions: caller.permissions,
            userId: caller.userId,
            apiKeyId: caller.apiKeyId,
        };
        const normalized: RestoreInput = { ...rawInput, databaseMapping: normalizeDatabaseMapping(rawInput.databaseMapping), confirmedCustomerDatabases: undefined, fileTargets: undefined, caller: writer };
        assertDatabaseTarget(normalized.targetDatabaseName);
        // Matched against every file of the archive in the one server process, so in the shapes a save takes, before anything is restored.
        const patternProblem = excludePatternsProblem((normalized.excludePatterns ?? []).filter((pattern) => pattern.trim().length > 0));
        if (patternProblem) throw new ValidationError(patternProblem, { field: "excludePatterns" });
        // Every restore passes here, before anything reads a target or the archive.
        await assertRestoreTargetsAllowed(normalized, caller);
        await assertIsRestoreTarget(normalized);
        const { file } = normalized;

        // Where each database of SQLite and Firebird goes, as the file it really is.
        const plan = await planFileTargets(normalized);
        if (plan) {
            normalized.fileTargets = plan;
            if (Array.isArray(normalized.databaseMapping)) normalized.databaseMapping = mappingOfPlan(normalized.databaseMapping, plan);
        }

        // Databases customers hold now on the server go back only once the request confirms it,
        // asked before anything touches the server. The restore checks the names it writes into
        // against these again.
        const overwritten = await assertCustomerDatabasesConfirmed(normalized, plan ? [...plan.values()].map(shownTarget) : undefined);
        const input: RestoreInput = { ...normalized, confirmedCustomerDatabases: overwritten.map((entry) => entry.database) };

        try {
            // Pre-flight: throws on permission/version/type incompatibility.
            await preflightRestore(input);
            // Checked right before the run is recorded, since the preflight above can take a while.
            assertNoDatabaseMaintenance("restore");
        } catch (error: unknown) {
            // A customer's restore refused here leaves its runs, failed, with the reason.
            if (input.shared && runTenantId) throw await recordRefusedRestore(input, runTenantId, error);
            throw error;
        }

        // Initial Structured Log
        const initialLog: LogEntry = {
            timestamp: new Date().toISOString(),
            message: input.shared ? `Starting restore of ${input.shared.databaseName}` : `Starting restore for ${path.basename(file)}`,
            level: 'info',
            type: 'general',
            stage: 'Initializing'
        };

        const startedAt = new Date();
        const run: Prisma.ExecutionUncheckedCreateInput = {
            ...(runTenantId ? { tenantId: runTenantId } : {}),
            type: 'Restore',
            status: 'Running',
            logs: JSON.stringify([initialLog]),
            startedAt,
            // The run of a customer never names the archive of the server it came from.
            path: input.shared ? null : file,
            metadata: JSON.stringify({ progress: 0, stage: 'Initializing' }),
            triggerType: input.triggerInfo?.type ?? null,
            triggerLabel: input.triggerInfo?.label ?? null,
        };

        // Start Logging Execution
        const provider = input.shared?.provider;
        let executionId: string;
        let providerRun: ProviderRun | null = null;
        if (input.shared && provider) {
            // Both runs or none, so the provider never misses a restore on its server.
            executionId = randomUUID();
            providerRun = { id: randomUUID(), provider: provider.name, customer: provider.customer };
            await prisma.$transaction([
                prisma.execution.create({ data: { ...run, id: executionId } }),
                prisma.execution.create({ data: providerRunData(providerRun, input, provider.tenantId, executionId, startedAt) }),
            ]);
        } else {
            executionId = (await prisma.execution.create({ data: run })).id;
        }

        // Run in background (do not await)
        runRestorePipeline(executionId, input, providerRun).catch(err => {
            svcLog.error("Background restore failed", { executionId }, wrapError(err));
        }).finally(() => onEnd?.());

        return {
            success: true,
            executionId,
            ...(providerRun ? { providerExecutionId: providerRun.id } : {}),
            ...(overwritten.length > 0 ? { overwritten } : {}),
            // For the audit entry of the caller, never for its answer.
            ...(plan ? { fileTargets: [...plan.values()] } : {}),
            message: "Restore started",
        };
    }
}

export const restoreService = new RestoreService();
