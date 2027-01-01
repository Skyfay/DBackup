"use client";

import { Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { splitPath, type FileEngine } from "@/lib/core/restore-target-path";
import { cn } from "@/lib/utils";
import { copyPath, ownPath, savedAt, type FileNote } from "./file-target-model";
import type { ServerDatabase } from "./restore-model";

/** What the fields need to know about the connection and the viewer. */
export interface FileFieldContext {
    engine: FileEngine;
    /** Any path, rather than the saved databases and a new name beside them. */
    anyPath: boolean;
    databases: ServerDatabase[];
}

interface FileTargetFieldProps {
    context: FileFieldContext;
    /** The database in the backup. */
    source: string;
    path: string;
    invalid: boolean;
    disabled: boolean;
    onChange: (path: string) => void;
}

/** The value of the entry for a path of its own, which no saved database is called. */
const OTHER = "\u0000other";

/** A file name behind its folder, which stands fixed in front of it for whoever may not pick another. */
function NameInFolder({ source, folder, path, invalid, disabled, onChange }: { source: string; folder: string; path: string; invalid: boolean; disabled: boolean; onChange: (path: string) => void }) {
    return (
        <div
            className={cn(
                "flex h-8 items-center overflow-hidden rounded-md border border-input font-mono text-sm shadow-xs focus-within:border-tone-ring focus-within:ring-2 focus-within:ring-tone-ring/50 dark:bg-input/30",
                invalid && "border-destructive",
                disabled && "opacity-50"
            )}
        >
            <span className="flex h-full max-w-[65%] min-w-0 shrink-0 items-center gap-1.5 bg-muted px-2.5 text-muted-foreground" title={folder}>
                <Lock className="size-3 shrink-0" aria-hidden="true" />
                {/* Cut off at its start, since the end tells two folders apart. */}
                <span className="truncate [direction:rtl]"><bdi dir="ltr">{folder}</bdi></span>
            </span>
            <input
                value={path.startsWith(folder) ? path.slice(folder.length) : path}
                onChange={(event) => onChange(`${folder}${event.target.value}`)}
                disabled={disabled}
                aria-invalid={invalid}
                aria-label={`File name for ${source} in ${folder}`}
                spellCheck={false}
                className="h-full min-w-0 flex-1 bg-transparent px-2.5 outline-none disabled:cursor-not-allowed"
            />
        </div>
    );
}

/** The whole path in one field. */
function WholePath({ source, path, invalid, disabled, onChange, placeholder }: { source: string; path: string; invalid: boolean; disabled: boolean; onChange: (path: string) => void; placeholder: string }) {
    return (
        <Input
            value={path}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            aria-invalid={invalid}
            aria-label={`Path for ${source} on the server`}
            placeholder={placeholder}
            spellCheck={false}
            className="h-8 font-mono text-sm md:text-sm"
        />
    );
}

/** One of the databases a Firebird connection saves, and a path of its own for whoever may pick one. */
export function SavedDatabaseSelect({ context, label, path, invalid = false, disabled = false, onChange, suggestion }: {
    context: FileFieldContext;
    label: string;
    path: string;
    invalid?: boolean;
    disabled?: boolean;
    onChange: (path: string) => void;
    /** The path another one starts with. */
    suggestion: string;
}) {
    const { databases, anyPath } = context;
    const listed = databases.filter((database) => database.path);
    const saved = savedAt(path, listed);
    return (
        <Select value={saved ? saved.name : anyPath ? OTHER : ""} onValueChange={(value) => onChange(value === OTHER ? suggestion : listed.find((database) => database.name === value)?.path ?? "")} disabled={disabled}>
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={label} aria-invalid={invalid}>
                <SelectValue placeholder="Pick a database" />
            </SelectTrigger>
            <SelectContent>
                {listed.map((database) => (
                    <SelectItem key={database.name} value={database.name}>
                        <span className="font-medium">{database.name}</span>
                        <span className="truncate font-mono text-xs text-muted-foreground">{database.path}</span>
                    </SelectItem>
                ))}
                {anyPath && <SelectItem value={OTHER}>Another path</SelectItem>}
            </SelectContent>
        </Select>
    );
}

/**
 * Where a database of SQLite or Firebird goes. Whoever may change the connection types the whole
 * path. Everyone else keeps the folder and changes the name of a SQLite file, or picks one of the
 * databases a Firebird connection saves.
 */
export function FileTargetField({ context, source, path, invalid, disabled, onChange }: FileTargetFieldProps) {
    const { engine, anyPath, databases } = context;
    const own = ownPath(source, databases, engine);
    if (engine === "sqlite") {
        return anyPath
            ? <WholePath source={source} path={path} invalid={invalid} disabled={disabled} onChange={onChange} placeholder="/path/to/database.db" />
            : <NameInFolder source={source} folder={splitPath(own).folder} path={path} invalid={invalid} disabled={disabled} onChange={onChange} />;
    }
    const taken = new Set(databases.flatMap((database) => database.path ?? []));
    return (
        <div className="space-y-1.5">
            <SavedDatabaseSelect context={context} label={`Database for ${source} on the server`} path={path} invalid={invalid} disabled={disabled} onChange={onChange} suggestion={own ? copyPath(own, taken) : ""} />
            {anyPath && !savedAt(path, databases) && <WholePath source={source} path={path} invalid={invalid} disabled={disabled} onChange={onChange} placeholder="/path/to/database.fdb" />}
        </div>
    );
}

const NOTE = { muted: "text-muted-foreground", warning: "text-warning", destructive: "text-destructive" } as const;

/** What happens at the path, under its field. */
export function FileNotes({ notes }: { notes: FileNote[] }) {
    return notes.map((note) => (
        <p key={note.text} className={cn("mt-1 text-xs break-words", NOTE[note.tone])}>
            {note.text}
        </p>
    ));
}
