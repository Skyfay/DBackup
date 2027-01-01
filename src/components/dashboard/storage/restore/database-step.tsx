"use client";

import { useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ViewSwitch } from "@/components/ui/view-switch";
import type { ViewMode } from "@/lib/core/table-preferences";
import { DatabaseLines } from "./database-lines";
import { DatabaseRows } from "./database-rows";
import { DatabaseTarget } from "./database-target";
import type { FileFieldContext } from "./file-target-field";
import type { DbFilter } from "./restore-model";
import { Section } from "./restore-parts";
import { SingleDump } from "./single-dump";
import type { RestoreDatabases } from "./use-restore-databases";

const VIEWS: ViewMode[] = ["table", "lines"];

interface DatabaseStepProps {
    databases: RestoreDatabases;
    /** Whether the backup names its databases. Older ones hold a single dump. */
    named: boolean;
    loading: boolean;
    canDownload: boolean;
    view: ViewMode;
    onView: (view: ViewMode) => void;
    onDownload: (name: string) => void;
}

/** The server the databases go to, then, once it answered, the databases as rows or as lines. */
export function DatabaseStep({ databases, named, loading, canDownload, view, onView, onDownload }: DatabaseStepProps) {
    const [filter, setFilter] = useState<DbFilter>("all");
    const serverName = databases.options.find((option) => option.id === databases.target)?.name ?? null;
    const { fileEngine, rights, server } = databases;
    const files = useMemo<FileFieldContext | null>(
        () => (fileEngine ? { engine: fileEngine, anyPath: rights?.anyPath ?? false, databases: server?.databases ?? [] } : null),
        [fileEngine, rights, server]
    );
    const viewSwitch = <ViewSwitch value={view} onChange={onView} views={VIEWS} />;

    let list: React.ReactNode;
    if (!databases.target || databases.problem) {
        // Nothing to rename or pick before it is clear what each database meets on the server.
        list = null;
    } else if (loading || !databases.ready) {
        list = <Skeleton className="h-64 w-full rounded-xl" />;
    } else if (!named) {
        list = <SingleDump databases={databases} files={files} />;
    } else if (view === "lines") {
        list = (
            <Section title="Databases" note="What comes back on the left, where it goes on the right. A click on one opens its rows." action={viewSwitch}>
                <DatabaseLines
                    rows={databases.rows}
                    serverName={serverName}
                    onOpen={(next) => {
                        setFilter(next);
                        onView("table");
                    }}
                />
            </Section>
        );
    } else {
        list = (
            <DatabaseRows
                rows={databases.rows}
                files={files}
                serverName={serverName}
                canDownload={canDownload}
                filter={filter}
                onFilter={setFilter}
                toolbarEnd={viewSwitch}
                onPick={databases.setPicked}
                onRename={databases.rename}
                onCopies={databases.asCopies}
                onOwnNames={databases.ownNames}
                onDownload={onDownload}
            />
        );
    }

    return (
        <div className="space-y-4 md:space-y-6">
            <DatabaseTarget databases={databases} />
            {list}
        </div>
    );
}
