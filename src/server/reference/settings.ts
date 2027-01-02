import { z } from "zod";

import { object, type RouteNotes } from "./describe";
import { SuccessResponse } from "./schemas/common";
import { SystemTask } from "./schemas/settings";

export const settingsNotes = {
    "GET /settings/system-tasks": {
        tag: "Settings",
        id: "listSystemTasks",
        title: "List System Tasks",
        answers: {
            200: { text: "System tasks", schema: z.array(SystemTask) },
        },
    },

    "POST /settings/system-tasks": {
        tag: "Settings",
        id: "updateSystemTask",
        title: "Update System Task",
        text: "Changes a system task. The configuration backup (`system.config_backup`) holds every secret of the instance, so it answers 403 to every API key, only a platform admin signed in to DBackup changes it.",
        body: {
            taskId: { example: "system.health_check" },
            schedule: { description: "Cron expression the scheduler can read", example: "*/5 * * * *" },
            enabled: "For a task that follows a setting, like Check for updates, this is that setting",
        },
        answers: {
            200: { text: "Task updated", schema: SuccessResponse },
            400: "An unknown task or a schedule the scheduler cannot read",
        },
    },

    "PUT /settings/system-tasks": {
        tag: "Settings",
        id: "runSystemTask",
        title: "Run System Task Now",
        text: "Starts a system task by hand and answers at once. The integrity check returns its run in History as `executionId`. The configuration backup (`system.config_backup`) answers 403 to every API key, only a platform admin signed in to DBackup starts it.",
        answers: {
            200: { text: "Task started", schema: object({
                success: z.boolean(),
                executionId: z.string().optional().describe("The run in History, for a task that writes one"),
            }) },
            400: "An unknown task",
            409: "The task is running already, or DBackup optimizes or copies its database",
        },
    },
} satisfies RouteNotes;
