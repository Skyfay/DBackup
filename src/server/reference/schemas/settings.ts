import { z } from "zod";

import { moment, object } from "../describe";

export const SystemTask = object({
    id: z.enum(["system.update_db_versions", "system.health_check", "system.clean_audit_logs", "system.check_for_updates", "system.sync_permissions", "system.config_backup", "system.integrity_check", "system.refresh_storage_stats", "system.warmup_storage_cache", "system.stuck_execution_check", "system.optimize_database"]).meta({ example: "system.health_check" }),
    name: z.string().meta({ example: "Health checks" }),
    label: z.string().meta({ description: "The same as name, kept for earlier clients", example: "Health checks" }),
    description: z.string(),
    schedule: z.string().meta({ example: "*/1 * * * *" }),
    runOnStartup: z.boolean(),
    enabled: z.boolean(),
    running: z.boolean(),
    nextRunAt: moment().nullable().describe("The next start on the schedule, none while it is off."),
    lastRunAt: moment().nullable(),
    lastRun: object({
        at: moment().describe("When it started."),
        durationMs: z.number().nullable().describe("How long it took, null when only the start is known from an older version."),
        ok: z.boolean().describe("False when the run needs a look"),
        summary: z.string().nullable().meta({ example: "2,418 removed" }),
        executionId: z.string().optional().describe("The run in History, for a task that writes one."),
        failed: z.boolean().optional().describe("The run stopped with an error, rather than with a result that needs a look."),
    }).nullable(),
    follows: object({
        part: z.enum(["general", "config-backup"]).describe("The part of the Settings page that holds the setting."),
        setting: z.string().meta({ description: "The setting as that part names it.", example: "Look for new versions" }),
    }).nullable().describe("The setting of another part of the Settings page that switches the task on and off"),
    timezone: z.string().meta({ example: "Europe/Zurich" }),
    platformAdminOnly: z.boolean().describe("Only a platform admin changes or starts it, see `platformAdminOnly` in the definitions."),
}).meta({ id: "SystemTask" });
