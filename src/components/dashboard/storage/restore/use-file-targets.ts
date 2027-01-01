"use client";

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { FileEngine } from "@/lib/core/restore-target-path";
import type { FileTargetCheck, FileTargetRights } from "@/services/restore/file-target-check";
import { copyPath, fileStateOf, ownPath, savedAt, type FileAnswer, type FileState } from "./file-target-model";
import type { DbChoice, ServerDatabase } from "./restore-model";

/** How long a path has to stay the same before the server looks at it, since each look may be a login over SSH. */
const QUIET_MS = 500;

/** What the page calls the single dump of an older backup, whose databases have no names. */
const SINGLE = "";

interface Answer {
    target: string;
    /** The question it answers, a later one is still open. */
    key: string;
    rights: FileTargetRights | null;
    byName: Map<string, FileAnswer>;
    failed: boolean;
}

interface Options {
    /** SQLite or Firebird, null for every other engine, for which this does nothing. */
    engine: FileEngine | null;
    target: string;
    /** The databases of the connection once it answered, null until then. */
    databases: ServerDatabase[] | null;
    choices: DbChoice[];
    setChoices: Dispatch<SetStateAction<DbChoice[]>>;
    /** The name or path for the single dump of an older backup, empty for its original database. */
    classicName: string;
}

/**
 * The paths a restore into SQLite or Firebird writes into: what the viewer may do with the files of
 * the connection, and for every path what lies there, asked again once it stops changing. A path that
 * was picked for a copy moves on by itself when another file has it already.
 */
export function useFileTargets({ engine, target, databases, choices, setChoices, classicName }: Options) {
    const [answer, setAnswer] = useState<Answer | null>(null);
    // Files of the server found in the way of a copy, which the next free name skips.
    const found = useRef(new Set<string>());

    const resolved = useMemo(
        () => (engine && databases ? choices.map((choice) => ({ ...choice, path: choice.path ?? ownPath(choice.name, databases, engine) })) : choices),
        [engine, databases, choices]
    );

    const current = answer && answer.target === target ? answer : null;
    const known = current?.rights !== undefined && current.rights !== null;

    const key = useMemo(() => {
        if (!engine || !target || !databases) return null;
        const wanted = resolved.filter((choice) => choice.selected && choice.path).map((choice) => {
            const saved = savedAt(choice.path as string, databases);
            return { originalName: choice.name, path: choice.path as string, body: saved ? { targetName: saved.name } : { targetPath: choice.path } };
        });
        const name = classicName.trim();
        const single = choices.length === 0 && name ? [{ originalName: SINGLE, path: name, body: { targetName: name } }] : [];
        return JSON.stringify([...wanted, ...single]);
    }, [engine, target, databases, resolved, choices.length, classicName]);

    useEffect(() => {
        if (key === null) return;
        const asked = JSON.parse(key) as { originalName: string; path: string; body: object }[];
        const abort = new AbortController();
        const settle = (data: FileTargetCheck | null) => {
            if (abort.signal.aborted) return;
            setAnswer((before) => ({
                target, key, failed: data === null,
                rights: data?.rights ?? (before?.target === target ? before.rights : null),
                byName: new Map((data?.targets ?? []).map((check) => [check.originalName, { path: asked.find((entry) => entry.originalName === check.originalName)?.path ?? "", check }])),
            }));
        };
        const timer = setTimeout(() => {
            fetch(`/api/adapters/${encodeURIComponent(target)}/restore-target`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ databases: asked.map(({ originalName, body }) => ({ originalName, ...body })) }),
                signal: abort.signal,
            })
                .then(async (res) => settle(res.ok ? ((await res.json()) as { data: FileTargetCheck }).data : null))
                .catch(() => settle(null));
        }, known ? QUIET_MS : 0);
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
        // `known` only picks the delay, it starts no question of its own.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, target]);

    useEffect(() => {
        found.current = new Set();
    }, [target]);

    const failed = current !== null && current.failed && current.key === key;
    const states = useMemo(() => {
        const map = new Map<string, FileState>();
        if (engine && databases) for (const choice of resolved) map.set(choice.id, fileStateOf(choice, databases, engine, current?.byName.get(choice.name), failed));
        return map;
    }, [engine, databases, resolved, current, failed]);

    // A copy whose name another file has already takes the next one.
    useEffect(() => {
        if (!current || !databases) return;
        const blocked = resolved.filter((choice) => {
            const given = choice.copy && choice.selected ? current.byName.get(choice.name) : undefined;
            if (!given || given.path !== choice.path) return false;
            return "problem" in given.check ? given.check.taken : given.check.state === "unsaved";
        });
        if (blocked.length === 0) return;
        for (const choice of blocked) found.current.add(choice.path as string);
        const moving = new Map(blocked.map((choice) => [choice.id, choice.name]));
        const taken = new Set([...found.current, ...databases.flatMap((database) => database.path ?? []), ...resolved.filter((choice) => !moving.has(choice.id)).flatMap((choice) => choice.path ?? [])]);
        const next = new Map<string, string>();
        for (const [id, name] of moving) {
            const path = copyPath(ownPath(name, databases, engine ?? "sqlite"), taken);
            taken.add(path);
            next.set(id, path);
        }
        setChoices((all) => all.map((choice) => (next.has(choice.id) ? { ...choice, path: next.get(choice.id) } : choice)));
    }, [current, databases, engine, resolved, setChoices]);

    const single = useMemo<FileState | null>(() => {
        const name = classicName.trim();
        if (!engine || !databases || !name || choices.length > 0) return null;
        const state: FileState = { path: name, kind: "checking", database: null, newFolders: [], size: null, usedBy: [] };
        const given = current?.byName.get(SINGLE);
        if (given?.path === name) {
            return "problem" in given.check ? { ...state, kind: "refused", problem: given.check.problem } : { ...state, ...given.check, kind: given.check.state };
        }
        return failed ? { ...state, kind: "refused", problem: "The name could not be checked. The log of DBackup has the details." } : state;
    }, [engine, databases, classicName, choices.length, current, failed]);

    return {
        /** The choices with the path of each. */
        choices: resolved,
        /** What the viewer may do with the files, null until the server said so. */
        rights: current?.rights ?? null,
        /** The server answered, or could not, so the fields can show. */
        settled: !engine || current !== null,
        states,
        /** Where the single dump of an older backup goes, null for its original database. */
        single,
        /** Files known to be in the way of a copy. */
        found,
    };
}
