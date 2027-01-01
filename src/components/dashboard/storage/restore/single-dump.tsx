"use client";

import { useState } from "react";
import { ChoiceCards } from "@/components/adapter/connection-mode-choice";
import { Input } from "@/components/ui/input";
import { FileNotes, SavedDatabaseSelect, type FileFieldContext } from "./file-target-field";
import { FIREBIRD_UNCHECKED, PATH_NOT_CHECKED, unsavedNote, type FileNote, type FileState } from "./file-target-model";
import { Section } from "./restore-parts";
import type { RestoreDatabases } from "./use-restore-databases";

/** What the page says about where the dump goes. */
function singleNotes(single: FileState | null): FileNote[] {
    if (single?.kind === "refused") return [{ tone: "destructive", text: single.problem ?? PATH_NOT_CHECKED }];
    if (single?.kind === "unchecked") return [{ tone: "warning", text: FIREBIRD_UNCHECKED }];
    if (single?.kind === "unsaved") return [{ tone: "warning", text: unsavedNote(single.path, single.usedBy) }];
    if (single?.kind === "saved") return [{ tone: "warning", text: `The database ${single.database} is overwritten.` }];
    return [];
}

/**
 * An older backup holds one dump without the names of its databases. It goes into the original
 * database, or into one named here. For Firebird that is a path, or only a saved database for
 * whoever may not change the connection.
 */
export function SingleDump({ databases, files }: { databases: RestoreDatabases; files: FileFieldContext | null }) {
    const [asNew, setAsNew] = useState(databases.classicName !== "");
    const firebird = files?.engine === "firebird";
    const savedOnly = firebird && !files.anyPath;
    const other = savedOnly
        ? { title: "Into another saved database", description: "One of the databases of this connection. It is overwritten." }
        : firebird
            ? { title: "Into another path", description: "A Firebird path. A file there is overwritten, DBackup cannot check it." }
            : { title: "Under a new name", description: "A database of that name is created beside the others." };
    return (
        <Section title="Database" note="This backup holds one dump without the names of its databases.">
            <ChoiceCards
                value={asNew ? "new" : "original"}
                onValueChange={(value) => {
                    setAsNew(value === "new");
                    if (value === "original") databases.setClassicName("");
                }}
                options={[
                    { value: "original", title: "Into the original database", description: "The dump goes back where it came from. What is there is overwritten." },
                    { value: "new", ...other },
                ]}
            />
            {asNew && (
                <div className="mt-3 max-w-md">
                    {savedOnly ? (
                        <SavedDatabaseSelect context={files} label="Database to restore into" path={databases.classicName} onChange={databases.setClassicName} suggestion="" />
                    ) : (
                        <Input
                            value={databases.classicName}
                            onChange={(event) => databases.setClassicName(event.target.value)}
                            placeholder={firebird ? "/path/to/database.fdb" : "shop_restored"}
                            className="font-mono"
                            aria-invalid={databases.single?.kind === "refused"}
                            aria-label={firebird ? "Path of the database" : "Name of the new database"}
                            autoFocus
                        />
                    )}
                    <FileNotes notes={singleNotes(databases.single)} />
                </div>
            )}
        </Section>
    );
}
