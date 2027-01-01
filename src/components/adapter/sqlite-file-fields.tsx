"use client";

import { useState } from "react";
import { useFieldArray, useFormContext } from "react-hook-form";
import { FolderOpen, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormControl, FormField, FormItem, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { FileBrowserDialog } from "@/components/system/file-browser-dialog";
import { SQLITE_FILES } from "@/components/system/file-browser-model";
import { nameSqliteFiles, sqliteFileName } from "@/lib/adapters/database/sqlite/databases";
import { sqliteRows } from "./sqlite-file-config";

/**
 * The database files of a SQLite connection, a path and a browse button each. The form asks for no
 * names. It only says under a file which name jobs and backups show when that is not its file name.
 */
export function SqliteFileFields({ sshCredentialId }: { sshCredentialId?: string | null }) {
    const { control, watch, setValue, formState } = useFormContext();
    const { fields, append, remove } = useFieldArray({ control, name: "config.databases" });
    const [browsing, setBrowsing] = useState<number | null>(null);

    const config = watch("config") as Record<string, unknown>;
    const rows = sqliteRows(config);
    const names = nameSqliteFiles(rows, sqliteRows((formState.defaultValues?.config ?? {}) as Record<string, unknown>));
    const many = fields.length > 1;
    const overSsh = config.mode === "ssh";
    const browsed = browsing === null ? "" : (rows[browsing]?.path ?? "");

    const nameNote = (index: number): string | null => {
        const path = rows[index]?.path ?? "";
        const own = sqliteFileName(path);
        if (!path.trim() || names[index].name === own) return null;
        const shared = rows.some((row, other) => other !== index && sqliteFileName(row.path) === own);
        return shared ? `, since another file is called ${own} too.` : ".";
    };

    return (
        <div className="space-y-2">
            {/* Every field names itself, so this is only text. */}
            <p className="text-sm leading-none font-medium">{many ? "Database files" : "Database file"}</p>
            {fields.map((row, index) => {
                const note = nameNote(index);
                return (
                    <FormField
                        key={row.id}
                        control={control}
                        name={`config.databases.${index}.path`}
                        render={({ field }) => (
                            <FormItem>
                                <div className="flex gap-2">
                                    <FormControl>
                                        <Input {...field} placeholder="/path/to/database.sqlite" aria-label={many ? `Database file ${index + 1}` : "Database file"} />
                                    </FormControl>
                                    <Button type="button" variant="outline" size="icon" onClick={() => setBrowsing(index)} title="Pick the database file" aria-label="Pick the database file">
                                        <FolderOpen className="h-4 w-4" />
                                    </Button>
                                    {many && (
                                        <Button type="button" variant="ghost" size="icon" onClick={() => remove(index)} title="Remove this file" aria-label={`Remove ${field.value || `file ${index + 1}`}`}>
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    )}
                                </div>
                                {note && (
                                    <p className="text-xs text-muted-foreground">
                                        Jobs and backups show it as <span className="font-medium text-foreground">{names[index].name}</span>
                                        {note}
                                    </p>
                                )}
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                );
            })}
            {!many && <p className="text-xs text-muted-foreground">Absolute path to .sqlite file</p>}
            <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => append({ name: "", path: "" })}>
                <Plus />
                Add another file
            </Button>
            <FileBrowserDialog
                open={browsing !== null}
                onOpenChange={(open) => !open && setBrowsing(null)}
                onSelect={(path) => {
                    if (browsing !== null) setValue(`config.databases.${browsing}.path`, path, { shouldDirty: true, shouldValidate: formState.isSubmitted });
                }}
                initialPath={browsed.startsWith("/") ? browsed : "/"}
                selectionType="file"
                title="Pick the database file"
                accept={SQLITE_FILES}
                remoteConfig={overSsh ? config : null}
                remoteAdapterId={overSsh ? "sqlite" : undefined}
                remoteSshCredentialId={overSsh ? sshCredentialId : undefined}
            />
        </div>
    );
}
