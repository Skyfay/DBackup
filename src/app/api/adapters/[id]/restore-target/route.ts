import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { unauthorized } from "@/lib/server/unauthorized";
import { headers } from "next/headers";
import { getAuthContext, checkPermissionWithContext } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { registerAdapters } from "@/lib/adapters";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { serviceRefusal } from "@/lib/server/permission-refusal";
import { connectionName } from "@/services/adapters/adapter-audit";
import { logProbe } from "@/services/adapters/probe-audit";
import { checkFileTargets } from "@/services/restore/file-target-check";

registerAdapters();

const log = logger.child({ route: "adapters/[id]/restore-target" });

const BodySchema = z.object({
    /** Empty asks only what the caller may do with the connection. */
    databases: z.array(z.object({
        originalName: z.string().max(4096),
        targetName: z.string().max(4096).optional(),
        targetPath: z.string().max(4096).optional(),
    }).refine((entry) => entry.targetName === undefined || entry.targetPath === undefined, "Send either targetName or targetPath, not both.")).max(1000).default([]),
});

/**
 * POST /api/adapters/[id]/restore-target
 * Where a restore into a SQLite or Firebird connection would write, for the restore page: what the
 * caller may do with its files, and for each database what lies at its target. Answers by the same
 * rules as the restore, so a target the caller may not write says only that. Written into the audit
 * log as `target_check` once it looked at the server.
 */
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
    const ctx = await getAuthContext(await headers());
    if (!ctx) return unauthorized();

    const { id } = await props.params;
    try {
        checkPermissionWithContext(ctx, PERMISSIONS.STORAGE.RESTORE);
        checkPermissionWithContext(ctx, PERMISSIONS.SOURCES.VIEW);

        const parsed = BodySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });

        const requests = parsed.data.databases.map((entry) => ({ originalName: entry.originalName, name: entry.targetName, path: entry.targetPath }));
        const { looked, ...data } = await checkFileTargets(id, requests, ctx);
        if (looked) await logProbe(ctx, "target_check", { record: { id, name: await connectionName(id) } }, true);
        return NextResponse.json({ success: true, data });
    } catch (error: unknown) {
        const refused = serviceRefusal(error);
        if (refused) return refused;
        await logProbe(ctx, "target_check", { record: { id, name: await connectionName(id) } }, false).catch(() => {});
        log.error("Checking the targets of a restore failed", { sourceId: id }, wrapError(error));
        return NextResponse.json({ success: false, error: "The path could not be checked. The log of DBackup has the details." }, { status: 500 });
    }
}
