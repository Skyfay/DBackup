import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AuthContext } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { IMAGE_SECURITY_HEADERS, servedImageType } from "@/lib/server/image-response";
import { auditService } from "@/services/audit-service";
import { apiKeyService } from "@/services/auth/api-key-service";
import { getLoginImageInfo, LOGIN_IMAGE_MAX_BYTES, readLoginImage, removeLoginImage, saveLoginImage } from "@/services/system/login-image-service";
import { SETTINGS_AREAS } from "@/services/system/settings-audit";
import { platformLogFor } from "@/services/system/settings-save";
import { getGeneralSettings, getSignInSettings, getTimezone } from "@/services/system/system-settings-service";
import { taskChanges, taskName, taskSnapshot } from "@/services/system/system-task-audit";
import { isPlatformAdminTask, isSystemTaskId, PLATFORM_ADMIN_TASK_REFUSAL, type SystemTaskId } from "@/services/system/system-task-definitions";
import { getSystemTaskRows, saveSystemTask, startSystemTask } from "@/services/system/system-task-settings";
import { userService } from "@/services/user/user-service";
import { apiRoute, firstIssue, refuse } from "../api-route";
import { uploadedPicture } from "./pictures";

const IMAGE_FIELD = "Login image";

const UNKNOWN_TASK = "Unknown system task";
const TaskId = z.string().refine(isSystemTaskId, { message: UNKNOWN_TASK }).transform((id) => id as SystemTaskId);

/**
 * A task of `platformAdminOnly`, the configuration backup, changes and starts only for a platform
 * admin with a session, never through an API key, since its file holds every secret of the instance.
 */
function platformTaskRefusal(ctx: AuthContext, task: SystemTaskId): Response | null {
    if (!isPlatformAdminTask(task) || (ctx.isPlatformAdmin && ctx.authMethod === "session")) return null;
    return refuse(403, PLATFORM_ADMIN_TASK_REFUSAL);
}

/** Writes a change of the settings into the log of the platform. */
const logSettings = (ctx: AuthContext, changes: { field: string; from: string | null; to: string | null }[]) =>
    auditService.log(ctx.userId, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.SYSTEM, { area: SETTINGS_AREAS.SIGN_IN, changes }, undefined, platformLogFor(ctx));

/** The settings of the instance that need a route: the picture of the login page, the system tasks and the time zone. */
export function settingsRoutes(app: FastifyInstance): void {
    /** The stored picture for the preview in the settings, also while the login page shows the logos. */
    apiRoute(app, {
        method: "GET",
        url: "/api/settings/login-image",
        requires: PERMISSIONS.SETTINGS.READ,
        failure: "The picture could not be loaded",
        handler: async () => {
            const image = await readLoginImage();
            // A stored row of another type than an upload is stored with is never served.
            const type = servedImageType(image?.mimeType);
            if (!image || !type) return refuse(404, "No picture");
            return new Response(Buffer.from(image.data), { headers: { ...IMAGE_SECURITY_HEADERS, "Content-Type": type, "Cache-Control": "private, no-store" } });
        },
    });

    /** A new picture for the login page, `file` in a form, in place of the one before. */
    apiRoute(app, {
        method: "POST",
        url: "/api/settings/login-image",
        requires: PERMISSIONS.SETTINGS.WRITE,
        failure: "The picture could not be saved.",
        handler: async ({ ctx, request }) => {
            const { bytes, name, refused } = await uploadedPicture(request, LOGIN_IMAGE_MAX_BYTES, "The picture is larger than 5 MB.");
            if (refused) return refused;
            const before = await getLoginImageInfo();
            const saved = await saveLoginImage(name, bytes);
            await logSettings(ctx, [{ field: IMAGE_FIELD, from: before?.fileName ?? null, to: saved.fileName }]);
            return Response.json({ success: true, data: saved });
        },
    });

    /** Removes the picture, and the login page shows the logos again. */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/settings/login-image",
        requires: PERMISSIONS.SETTINGS.WRITE,
        failure: "The picture could not be removed.",
        handler: async ({ ctx }) => {
            const [before, { loginLook }] = await Promise.all([getLoginImageInfo(), getSignInSettings()]);
            if (!before) return Response.json({ success: true });
            await removeLoginImage();
            await logSettings(ctx, [
                { field: IMAGE_FIELD, from: before.fileName, to: null },
                ...(loginLook === "image" ? [{ field: "Login page", from: "Your own image", to: "DBackup logos" }] : []),
            ]);
            return Response.json({ success: true });
        },
    });

    /** The system tasks with their schedule and their last run. */
    apiRoute(app, {
        method: "GET",
        url: "/api/settings/system-tasks",
        requires: PERMISSIONS.SETTINGS.READ,
        failure: "The system tasks could not be loaded",
        handler: async () => {
            const { timezone } = await getGeneralSettings();
            const rows = await getSystemTaskRows(timezone);
            // The fields of earlier versions stay, the label and the start of the last run included.
            return Response.json(rows.map((row) => ({ ...row, label: row.name, lastRunAt: row.lastRun?.at ?? null, timezone })));
        },
    });

    /** Changes the schedule of a system task, its run at the start, or whether it runs at all. */
    apiRoute(app, {
        method: "POST",
        url: "/api/settings/system-tasks",
        requires: PERMISSIONS.SETTINGS.WRITE,
        body: z.object({ taskId: TaskId, schedule: z.string().trim().min(1).optional(), runOnStartup: z.boolean().optional(), enabled: z.boolean().optional() }),
        invalid: firstIssue,
        failure: "Failed to save the task",
        handler: async ({ ctx, body: { taskId: task, ...input } }) => {
            const refused = platformTaskRefusal(ctx, task);
            if (refused) return refused;
            const before = await taskSnapshot(task);
            await saveSystemTask(task, input);
            const after = await taskSnapshot(task);
            // Switching a task on or off alone reads as that, anything else as a change with its values.
            const switchedOnly = input.enabled !== undefined && input.schedule === undefined && input.runOnStartup === undefined;
            await auditService.log(ctx.userId, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.SYSTEM, {
                task: after.name,
                name: after.name,
                ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
                ...(switchedOnly ? {} : { changes: taskChanges(before, after) }),
            }, task, platformLogFor(ctx));
            return Response.json({ success: true });
        },
    });

    /** Starts a system task now. */
    apiRoute(app, {
        method: "PUT",
        url: "/api/settings/system-tasks",
        requires: PERMISSIONS.SETTINGS.WRITE,
        body: z.object({ taskId: TaskId }),
        invalid: UNKNOWN_TASK,
        failure: "The task could not be started",
        handler: async ({ ctx, body: { taskId: task } }) => {
            const refused = platformTaskRefusal(ctx, task);
            if (refused) return refused;
            // Like a job started through the API, the run names the key instead of its owner.
            const started = ctx.authMethod === "apikey" && ctx.apiKeyId
                ? await startSystemTask(task, (await apiKeyService.getById(ctx.apiKeyId)).name, "Api")
                : await startSystemTask(task, (await userService.nameOf(ctx.userId)) ?? "Manual");
            if (!started.started) return refuse(409, started.reason);
            const name = taskName(task);
            await auditService.log(ctx.userId, AUDIT_ACTIONS.EXECUTE, AUDIT_RESOURCES.SYSTEM, { task: name, name }, task, platformLogFor(ctx));
            return Response.json({ success: true, ...(started.executionId ? { executionId: started.executionId } : {}) });
        },
    });

    /** The time zone the scheduler runs in, which the pages show schedules and next runs in. */
    apiRoute(app, {
        method: "GET",
        url: "/api/system/timezone",
        signedIn: "one setting of the instance that every page with a schedule needs and that tells nothing about a tenant",
        failure: "The time zone could not be loaded",
        handler: async () => Response.json({ schedulerTimezone: await getTimezone() }),
    });
}
