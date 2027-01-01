"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AdapterOption } from "@/components/dashboard/jobs/job-form-schema";
import type { FileInfo } from "@/components/dashboard/storage/file-info";
import { getAdapterDefinition } from "@/lib/adapters/definitions";
import { compareVersions } from "@/lib/utils";
import { getCustomerDatabases } from "@/client/actions/tenant/database-assignments";
import { isFileEngine } from "@/lib/core/restore-target-path";
import { buildFileRows, copyPath, nameOfFile, ownPath } from "./file-target-model";
import { buildDbRows, copyName, type CustomerHolders, type DbChoice, type ServerDatabase } from "./restore-model";
import { useFileTargets } from "./use-file-targets";

/** Adapters whose connections list the databases they have, which a restore can write over. */
const SERVER_ADAPTERS = ["mysql", "mariadb", "postgres", "mongodb", "mssql", "azure-sql", "cloudflare-d1", "redis", "valkey", "firebird", "sqlite"];

/** Whether the picked server can take the backup, and what the page says about it. */
export interface Compatibility {
    ok: boolean;
    text: string;
}

interface ServerState {
    /** The connection it was read from, so a server picked a moment ago never shows the last one. */
    id: string;
    databases: ServerDatabase[];
    version?: string;
    edition?: string;
    /** Why DBackup could not connect to it, like an address that refuses. */
    problem?: string;
}

interface StatsAnswer {
    success?: boolean;
    message?: string;
    databases?: ServerDatabase[];
    serverVersion?: string;
    serverEdition?: string;
}

const UNREACHABLE = "It did not answer.";

/** A connection that can take a backup of this type, and that nobody has closed for restores. */
function canTake(option: AdapterOption, type: string): boolean {
    try {
        if (option.metadata && JSON.parse(option.metadata).isRestoreExcluded) return false;
    } catch {
        // Metadata that cannot be read does not close the connection.
    }
    if (!type) return true;
    const adapter = option.adapterId.toLowerCase();
    if (type === "mysql" || type === "mariadb") return adapter === "mysql" || adapter === "mariadb";
    return adapter === type;
}

/**
 * The databases of a backup and the server they go to: the servers that can take them, what
 * that server has now, whether its version fits, and the name each database gets there. Every
 * database starts ticked, or only the ones in `picked` when the backup holds one of them, like a
 * restore started from a day of the Database Explorer.
 */
export function useRestoreDatabases(file: FileInfo | null, analyzed: string[], sizes: Map<string, number>, sourceType: string, picked: string[] = []) {
    const type = sourceType.toLowerCase();
    const engine = getAdapterDefinition(type)?.name ?? sourceType;
    const isServer = SERVER_ADAPTERS.includes(type);
    // The databases of SQLite and Firebird are files, so their target is a path.
    const fileEngine = isFileEngine(type) ? type : null;

    const [connections, setConnections] = useState<AdapterOption[] | null>(null);
    const [target, pickTarget] = useState("");
    const [server, setServer] = useState<ServerState | null>(null);
    const [loadingServer, setLoadingServer] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [choices, setChoices] = useState<DbChoice[]>([]);
    // Older backups hold one dump without names. They take a single target name, or none for the original.
    const [classicName, setClassicName] = useState("");

    /** Picks the server. The paths belong to the one before, so they start over. */
    const setTarget = useCallback((id: string) => {
        pickTarget(id);
        setChoices((current) => current.map(({ path: _path, copy: _copy, ...choice }) => choice));
    }, []);

    useEffect(() => {
        let ignore = false;
        fetch("/api/adapters?type=database")
            .then((res) => (res.ok ? res.json() : []))
            .then((data: AdapterOption[]) => !ignore && setConnections(data))
            .catch(() => !ignore && setConnections([]));
        return () => {
            ignore = true;
        };
    }, []);

    const pickedKey = picked.join("\u0000");
    useEffect(() => {
        const wanted = pickedKey ? pickedKey.split("\u0000") : [];
        const narrow = analyzed.some((name) => wanted.includes(name));
        setChoices(analyzed.map((name) => ({ id: name, name, targetName: name, selected: !narrow || wanted.includes(name) })));
    }, [analyzed, pickedKey]);

    useEffect(() => {
        if (!target) {
            setServer(null);
            return;
        }
        let ignore = false;
        setLoadingServer(true);
        fetch("/api/adapters/database-stats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceId: target }) })
            .then((res) => res.json().catch(() => null) as Promise<StatsAnswer | null>)
            .then((data) => {
                if (ignore) return;
                // A server that cannot be reached says so right away, not first when the restore starts.
                if (!data?.success) {
                    setServer({ id: target, databases: [], problem: data?.message || UNREACHABLE });
                    return;
                }
                setServer({ id: target, databases: data.databases ?? [], version: data.serverVersion, edition: data.serverEdition });
            })
            .catch(() => !ignore && setServer({ id: target, databases: [], problem: UNREACHABLE }))
            .finally(() => !ignore && setLoadingServer(false));
        return () => {
            ignore = true;
        };
    }, [target, attempt]);

    // The server as it answered for the connection picked now, nothing while that is still open.
    const answered = server && server.id === target && !loadingServer ? server : null;
    const problem = answered?.problem ?? null;
    const files = useFileTargets({ engine: fileEngine, target, databases: answered && !problem ? answered.databases : null, choices, setChoices, classicName });
    /** The picked server answered, so the databases can show what happens to each there. */
    const ready = answered !== null && problem === null && files.settled;
    const retryServer = useCallback(() => setAttempt((count) => count + 1), []);

    const options = useMemo(() => (connections ?? []).filter((option) => canTake(option, type)), [connections, type]);

    const compatibility = useMemo<Compatibility | null>(() => {
        if (!file || !answered?.version) return null;
        if (file.engineVersion && compareVersions(file.engineVersion, answered.version) > 0) {
            return { ok: false, text: `The backup comes from ${engine} ${file.engineVersion}, the server runs ${answered.version}. DBackup does not restore a newer backup onto an older server.` };
        }
        if (type === "mssql" && file.engineEdition && answered.edition && (file.engineEdition === "Azure SQL Edge") !== (answered.edition === "Azure SQL Edge")) {
            return { ok: false, text: `A backup of ${file.engineEdition} cannot be restored onto ${answered.edition}, they are not compatible.` };
        }
        if (!file.engineVersion) return null;
        return compareVersions(file.engineVersion, answered.version) === 0
            ? { ok: true, text: `Same version as the backup, ${engine} ${answered.version}` }
            : { ok: true, text: `${engine} ${file.engineVersion} into the newer ${answered.version}` };
    }, [file, answered, engine, type]);

    // The databases customers hold now among the names the restore writes into, which the page marks
    // and the confirmation asks about. Read again a moment after the names stop changing.
    const [holders, setHolders] = useState<{ target: string; names: string; held: CustomerHolders } | null>(null);
    const wanted = useMemo(() => {
        const targets = files.choices.filter((choice) => choice.selected).map((choice) => {
            if (!fileEngine) return choice.targetName;
            const file = files.states.get(choice.id);
            return file && file.kind !== "refused" && file.kind !== "checking" ? nameOfFile(file) : "";
        });
        return [...new Set(targets.filter((name) => name.trim()))].sort().join("\u0000");
    }, [fileEngine, files.choices, files.states]);
    useEffect(() => {
        if (!target || !wanted || !isServer) return;
        let ignore = false;
        const timer = setTimeout(() => {
            getCustomerDatabases(target, wanted.split("\u0000"))
                .then((result) => {
                    if (ignore || !result.success) return;
                    setHolders({ target, names: wanted, held: new Map(result.data.map((entry) => [entry.database, entry.customer])) });
                })
                .catch(() => undefined);
        }, 300);
        return () => {
            ignore = true;
            clearTimeout(timer);
        };
    }, [target, wanted, isServer]);
    const held = holders && holders.target === target ? holders.held : null;

    const rows = useMemo(() => {
        const databases = answered?.databases ?? [];
        return fileEngine ? buildFileRows(files.choices, databases, sizes, files.states, held ?? undefined) : buildDbRows(choices, databases, sizes, held ?? undefined);
    }, [choices, answered, sizes, fileEngine, files.choices, files.states, held]);

    const setPicked = useCallback((ids: string[], selected: boolean) => {
        const picked = new Set(ids);
        setChoices((current) => current.map((choice) => (picked.has(choice.id) ? { ...choice, selected } : choice)));
    }, []);

    /** Another name for a database on the server, or another path for a file. */
    const rename = useCallback((id: string, value: string) => {
        setChoices((current) => current.map((choice) => (choice.id !== id ? choice : fileEngine ? { ...choice, path: value, copy: false } : { ...choice, targetName: value })));
    }, [fileEngine]);

    /** Restores these beside what the server has, each under a free name like shop_restored. */
    const asCopies = useCallback((ids: string[]) => {
        setChoices((current) => {
            const chosen = new Set(ids);
            if (fileEngine) {
                const databases = answered?.databases ?? [];
                const taken = new Set([...databases.flatMap((database) => database.path ?? []), ...files.found.current, ...current.filter((choice) => !chosen.has(choice.id)).flatMap((choice) => choice.path ?? [])]);
                return current.map((choice) => {
                    const own = chosen.has(choice.id) ? ownPath(choice.name, databases, fileEngine) : "";
                    if (!own) return choice;
                    const path = copyPath(own, taken);
                    taken.add(path);
                    return { ...choice, path, copy: true, selected: true };
                });
            }
            const taken = new Set([...(answered?.databases ?? []).map((database) => database.name), ...current.filter((choice) => !chosen.has(choice.id)).map((choice) => choice.targetName)]);
            return current.map((choice) => {
                if (!chosen.has(choice.id)) return choice;
                const name = copyName(choice.name, taken);
                taken.add(name);
                return { ...choice, targetName: name, selected: true };
            });
        });
    }, [answered, fileEngine, files.found]);

    /** Back to the names they have in the backup, a file to its own path. */
    const ownNames = useCallback((ids: string[]) => {
        const chosen = new Set(ids);
        setChoices((current) => current.map((choice) => (chosen.has(choice.id) ? { ...choice, targetName: choice.name, path: undefined, copy: false } : choice)));
    }, []);

    return {
        engine, isServer, fileEngine, rights: files.rights, single: files.single, options, connectionsLoaded: connections !== null, target, setTarget, server: answered, loadingServer,
        problem, ready, retryServer, compatibility, choices: files.choices, rows, setPicked, rename, asCopies, ownNames, classicName, setClassicName,
    };
}

export type RestoreDatabases = ReturnType<typeof useRestoreDatabases>;
