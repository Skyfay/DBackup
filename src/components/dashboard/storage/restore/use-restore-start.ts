"use client";

import { useCallback, useRef, useState, type MutableRefObject } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { FileInfo } from "@/components/dashboard/storage/file-info";
import type { RestoreMode } from "@/components/dashboard/storage/restore-scope";
import type { KeyOverrideBody } from "@/hooks/use-encryption-key-recovery";
import { useUserPreferences } from "@/hooks/use-user-preferences";
import type { DbChoice, DbRow, FolderChoice } from "./restore-model";
import { runHref } from "@/components/dashboard/history/run-links";

/** Why the server turned a start down, and whether an admin login could help. */
export interface RestoreFailure {
    error: string;
    needsAdmin: boolean;
}

/** The login a server usually has for creating databases, as the first guess of the form. */
const ADMIN_USERS: Record<string, string> = { postgres: "postgres", mssql: "sa", "azure-sql": "sa", mongodb: "admin" };

interface Options {
    file: FileInfo | null;
    destinationId: string;
    scope: RestoreMode;
    sourceType: string;
    target: string;
    /** Every database with whether it is picked. Sent whole, since a missing one means all of them. */
    choices: DbChoice[];
    /** What happens to each, which says for SQLite and Firebird which file a database goes into. */
    rows: DbRow[];
    /** SQLite and Firebird: adds the files the connection does not save to it once the restore is done. */
    addToConnection: boolean;
    classicName: string;
    folders: FolderChoice[];
    excludePatterns: string[];
    keyOverrideRef: MutableRefObject<KeyOverrideBody>;
}

/** One database of the request. A file goes by its path unless it is a database the connection saves. */
export function mappingOf(choice: DbChoice, row: DbRow | undefined) {
    const entry = { originalName: choice.name, selected: choice.selected };
    if (!row?.file || !choice.selected) return { ...entry, targetName: choice.targetName };
    return row.file.database !== null ? { ...entry, targetName: row.file.database } : { ...entry, targetPath: row.file.path };
}

/** What the confirmation agreed to. */
export interface RestoreConsent {
    /** Overwrites databases customers hold on a shared server. */
    overwriteCustomerDatabases: boolean;
    /** Replaces a file the connection does not save, or one Firebird tells nothing about. */
    overwriteUnsavedFiles: boolean;
}

/**
 * Starts a restore. It runs in the background, so success moves on to its run in History or back
 * to the Backups page. A start the server turns down keeps the page and says why.
 */
export function useRestoreStart(options: Options) {
    const { file, destinationId, scope, sourceType, target, choices, rows, addToConnection, classicName, folders, excludePatterns, keyOverrideRef } = options;
    const router = useRouter();
    const { autoRedirectOnJobStart } = useUserPreferences();
    const [restoring, setRestoring] = useState(false);
    const [failure, setFailure] = useState<RestoreFailure | null>(null);
    const [adminUser, setAdminUser] = useState(ADMIN_USERS[sourceType.toLowerCase()] ?? "root");
    const [adminPassword, setAdminPassword] = useState("");
    // What the confirmation answered, kept for a retry with an admin login.
    const agreed = useRef<RestoreConsent | null>(null);

    const start = useCallback(async (withAdmin = false, consent?: RestoreConsent) => {
        if (!file) return;
        if (consent) agreed.current = consent;
        setRestoring(true);
        try {
            const payload = {
                file: file.path,
                // Tells the server which half was asked for, so the half this page never showed is not read as all of it.
                scope,
                targetSourceId: target || undefined,
                targetDatabaseName: classicName.trim() || undefined,
                databaseMapping: choices.length > 0 ? choices.map((choice) => mappingOf(choice, rows.find((row) => row.id === choice.id))) : undefined,
                directoryMapping: folders.length > 0
                    ? folders.map((folder) => ({
                        entryId: folder.entryId,
                        targetConfigId: folder.targetConfigId,
                        targetPath: folder.targetPath.trim(),
                        selected: folder.selected,
                        ...(folder.selection !== null ? { paths: folder.selection } : {}),
                    }))
                    : undefined,
                ...(excludePatterns.length > 0 ? { excludePatterns } : {}),
                privilegedAuth: withAdmin ? { user: adminUser, password: adminPassword } : undefined,
                // What the confirmation named and the person agreed to.
                ...(agreed.current?.overwriteCustomerDatabases ? { overwriteCustomerDatabases: true } : {}),
                ...(agreed.current?.overwriteUnsavedFiles ? { overwriteUnsavedFiles: true } : {}),
                ...(addToConnection ? { addToConnection: true } : {}),
                // The run happens in the background with nobody to ask, so the key travels with it.
                ...keyOverrideRef.current,
            };
            const res = await fetch(`/api/storage/${destinationId}/restore`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const data: { success?: boolean; executionId?: string; error?: string } = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
                toast.success("Restore started in the background");
                router.push(autoRedirectOnJobStart && data.executionId
                    ? runHref(data.executionId, "restore")
                    : `/dashboard/backups?at=${encodeURIComponent(destinationId)}`);
                return;
            }
            const error = data.error || "The restore could not start";
            setFailure({ error, needsAdmin: /access denied|permission denied|user permissions\?/i.test(error) });
        } catch {
            setFailure({ error: "The restore could not start, the request failed.", needsAdmin: false });
        } finally {
            setRestoring(false);
        }
    }, [file, scope, target, classicName, choices, rows, addToConnection, folders, excludePatterns, adminUser, adminPassword, keyOverrideRef, destinationId, router, autoRedirectOnJobStart]);

    return { restoring, failure, dismissFailure: () => setFailure(null), start, adminUser, setAdminUser, adminPassword, setAdminPassword };
}
