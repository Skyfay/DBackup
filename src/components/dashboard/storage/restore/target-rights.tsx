"use client";

import { Check, Info, Lock } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { FileEngine } from "@/lib/core/restore-target-path";
import type { FileTargetRights } from "@/services/restore/file-target-check";

function RightsLine({ kind, children }: { kind: "can" | "cannot" | "info"; children: React.ReactNode }) {
    const Icon = { can: Check, cannot: Lock, info: Info }[kind];
    return (
        <p className={cn("flex items-start gap-2.5 text-sm", kind === "info" && "text-muted-foreground")}>
            <Icon className={cn("mt-0.5 size-4 shrink-0", kind === "can" ? "text-success" : "text-muted-foreground")} aria-hidden="true" />
            <span className="min-w-0">{children}</span>
        </p>
    );
}

const Strong = ({ children }: { children: React.ReactNode }) => <strong className="font-semibold">{children}</strong>;

function SqliteRights({ rights }: { rights: FileTargetRights }) {
    if (rights.anyPath) {
        return (
            <>
                {rights.onThisServer
                    ? <RightsLine kind="can">You can change <Strong>the whole path</Strong> on the DBackup server, because you are a platform admin.</RightsLine>
                    : <RightsLine kind="can">You can change <Strong>the whole path</Strong>, also to a new folder on this server.</RightsLine>}
                {rights.onThisServer && rights.inContainer && <RightsLine kind="info">DBackup runs in a container. Only a folder that is mounted into it reaches the host.</RightsLine>}
                {rights.login && <RightsLine kind="info">New files and folders belong to the SSH login <Strong>{rights.login}</Strong>. An app that runs as another user may not be able to open them.</RightsLine>}
            </>
        );
    }
    return (
        <>
            <RightsLine kind="can">You can overwrite the databases of this connection, or restore <Strong>under a new name in the same folder</Strong>.</RightsLine>
            <RightsLine kind="cannot">
                {rights.onThisServer
                    ? <>These files are on the DBackup server. Only a platform admin can pick <Strong>another folder</Strong> there. </>
                    : <><Strong>Another folder</Strong> needs the right <Strong>Change databases</Strong>. Ask an admin of your team. </>}
                <span className="text-muted-foreground">To look at the data yourself, download the database instead.</span>
            </RightsLine>
        </>
    );
}

function FirebirdRights({ rights }: { rights: FileTargetRights }) {
    return rights.anyPath ? (
        <>
            <RightsLine kind="can">You can restore into a saved database or to <Strong>any path</Strong> on this server.</RightsLine>
            <RightsLine kind="info">The folder has to exist already, and Firebird needs the right to write there.</RightsLine>
        </>
    ) : (
        <>
            <RightsLine kind="can">You can restore into <Strong>the databases saved in this connection</Strong>. They are overwritten.</RightsLine>
            <RightsLine kind="cannot"><Strong>A new database or another path</Strong> needs the right <Strong>Change databases</Strong>. Ask an admin of your team.</RightsLine>
        </>
    );
}

/** What the viewer may do with the files of the picked connection, before they type a path. */
export function TargetRights({ engine, rights }: { engine: FileEngine; rights: FileTargetRights }) {
    return (
        <div className="mt-4 space-y-2 rounded-lg bg-muted px-4 py-3.5">
            {engine === "sqlite" ? <SqliteRights rights={rights} /> : <FirebirdRights rights={rights} />}
        </div>
    );
}

/** Offers to add the files the connection does not save yet, so its jobs back them up too. */
export function AddToConnection({ engine, paths, serverName, checked, onChange }: { engine: FileEngine; paths: string[]; serverName: string; checked: boolean; onChange: (checked: boolean) => void }) {
    const one = engine === "sqlite" ? "file" : "database";
    return (
        <div className="flex items-start gap-3 rounded-xl border bg-card px-4 py-4 shadow-sm md:px-5">
            <Checkbox id="restore-add-to-connection" checked={checked} onCheckedChange={(on) => onChange(on === true)} className="mt-0.5" />
            <Label htmlFor="restore-add-to-connection" className="block min-w-0 leading-snug font-medium">
                {paths.length === 1 ? `Back up the new ${one} from now on` : `Back up the ${paths.length} new ${one}s from now on`}
                <span className="mt-1 block text-sm font-normal break-words text-muted-foreground">
                    Adds {paths.map((path, index) => (
                        <span key={path}>{index > 0 ? (index === paths.length - 1 ? " and " : ", ") : ""}<span className="font-mono text-xs">{path}</span></span>
                    ))} to the connection {serverName} once the restore is done.
                </span>
            </Label>
        </div>
    );
}
