"use server"

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { checkPermission } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { isValidTimezone } from "@/lib/utils";
import { MAX_CONCURRENT_JOBS, saveGeneralSettings, saveSignInSettings } from "@/services/system/system-settings-service";
import { savePasswordPolicy } from "@/services/auth/password-policy-service";
import { generalSettings, passwordSettings, signInSettings, SETTINGS_AREAS } from "@/services/system/settings-audit";
import { MAX_PASSWORD_LENGTH, MAX_SPECIAL_CHARACTERS, MIN_PASSWORD_LENGTH, PASSWORD_LEVELS } from "@/lib/auth/password-policy";
import { SESSION_DURATION_LIMITS } from "@/lib/auth/session-lifetime";
import { MAX_HEALTH_INTERVAL_MINUTES, MIN_HEALTH_INTERVAL_MINUTES } from "@/lib/core/health-pacing";
import { invalid, savePart, type SaveResult } from "@/services/system/settings-save";

const generalSchema = z.object({
    instanceName: z.string().trim().max(50),
    timezone: z.string().refine(isValidTimezone, { message: "Invalid IANA timezone" }),
    maxConcurrentJobs: z.coerce.number().int().min(1).max(MAX_CONCURRENT_JOBS),
    // 0 disables the watchdog. The upper bound is a week, past which a run that reports no
    // progress is not worth waiting for under any configuration.
    stuckTimeoutMinutes: z.coerce.number().int().min(0).max(10080),
    maxRunMinutes: z.coerce.number().int().min(0).max(43200),
    checkForUpdates: z.boolean(),
    showQuickSetup: z.boolean(),
    healthyCheckMinutes: z.coerce.number().int().min(MIN_HEALTH_INTERVAL_MINUTES).max(MAX_HEALTH_INTERVAL_MINUTES),
    healthCheckSpread: z.boolean(),
    healthCheckWindowStart: z.coerce.number().int().min(0).max(59),
    healthCheckWindowEnd: z.coerce.number().int().min(0).max(59),
}).refine((value) => value.healthCheckWindowStart <= value.healthCheckWindowEnd, {
    message: "The window has to start before it ends.",
    path: ["healthCheckWindowEnd"],
});

const signInSchema = z.object({
    sessionDuration: z.coerce.number().int().min(SESSION_DURATION_LIMITS.min).max(SESSION_DURATION_LIMITS.max),
    passkeyLogin: z.boolean(),
    loginLook: z.enum(["logos", "image"]),
});

const passwordSchema = z.object({
    level: z.enum(PASSWORD_LEVELS),
    minLength: z.coerce.number().int().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
    upper: z.boolean(),
    lower: z.boolean(),
    digits: z.boolean(),
    special: z.coerce.number().int().min(0).max(MAX_SPECIAL_CHARACTERS),
    notName: z.boolean(),
});

export async function saveGeneralSettingsAction(input: z.infer<typeof generalSchema>): Promise<SaveResult> {
    const user = await checkPermission(PERMISSIONS.SETTINGS.WRITE);

    const parsed = generalSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error.issues);
    const result = await savePart(user.id, SETTINGS_AREAS.GENERAL, generalSettings, () => saveGeneralSettings(parsed.data));
    if (result.success) revalidatePath("/dashboard/settings");
    return result;
}

export async function saveSignInSettingsAction(input: z.infer<typeof signInSchema>): Promise<SaveResult> {
    const user = await checkPermission(PERMISSIONS.SETTINGS.WRITE);

    const parsed = signInSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error.issues);
    const result = await savePart(user.id, SETTINGS_AREAS.SIGN_IN, signInSettings, () => saveSignInSettings(parsed.data));
    if (result.success) revalidatePath("/dashboard/settings");
    return result;
}

export async function savePasswordSettingsAction(input: z.infer<typeof passwordSchema>): Promise<SaveResult> {
    const user = await checkPermission(PERMISSIONS.SETTINGS.WRITE);

    const parsed = passwordSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error.issues);
    const result = await savePart(user.id, SETTINGS_AREAS.PASSWORDS, passwordSettings, () => savePasswordPolicy(parsed.data));
    if (result.success) revalidatePath("/dashboard/settings");
    return result;
}
