"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Globe } from "lucide-react";
import { useReadPageAgain } from "@/client/pages";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useIsMobileState } from "@/hooks/use-mobile";
import { useVisibleInterval } from "@/hooks/use-visible-interval";
import type { SettingsModel } from "@/services/system/settings-types";
import { ConfigBackupPart } from "./config-backup-part";
import { DatabasePart } from "./database-part";
import { GeneralPart } from "./general-part";
import { HttpsPart } from "./https-part";
import { NotificationsPart } from "./notifications-part";
import { PasswordsPart } from "./passwords-part";
import { PrivacyPart } from "./privacy-part";
import { RateLimitsPart } from "./rate-limits-part";
import { RecentlyDeletedFrame } from "./recently-deleted-frame";
import { RetentionPart } from "./retention-part";
import { SettingsFrameContext } from "./settings-frame";
import { searchSettings, settingsIndex, type SettingEntry } from "./settings-index";
import { RAIL_STICKY, SettingsNav, SettingsPhoneList, SettingsSearchField } from "./settings-nav";
import { isTenantPart, partFromAddress, partOf, settingsGroups, type SettingsPartId } from "./settings-parts";
import { SettingsResults } from "./settings-search";
import { SettingsSkeleton } from "./settings-skeleton";
import { partStates } from "./settings-states";
import { SignInPart } from "./sign-in-part";
import { TasksPart } from "./tasks-part";

/** The ring a setting the search picked shows for a moment. */
const MARK = ["ring-2", "ring-ring/60", "ring-offset-4", "ring-offset-card"];

interface SettingsClientProps {
    model: SettingsModel;
    /** The name of the viewer, as the example in the metadata of the Privacy part. */
    viewerName: string;
    /** A line above the page, like that the settings of the platform count for every tenant. */
    note?: React.ReactNode;
}

/**
 * The Settings page: its parts on the left with the state of each and a search above them, the
 * open part beside them. A phone lists the parts and opens each as a page of its own. The open
 * part lives in the address, and leaving one with unsaved changes asks first. With one tenant it
 * holds Recently deleted as well, as before tenants, when the model brings it.
 */
export function SettingsClient({ model, viewerName, note }: SettingsClientProps) {
    const router = useRouter();
    const readAgain = useReadPageAgain();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const isMobile = useIsMobileState();
    // Recently deleted belongs to the tenant, so it is only a part here when the model brings it.
    const withTrash = model.trash !== null;
    const fromAddress = partFromAddress(searchParams.get("part"), searchParams.get("tab"));
    const addressed = fromAddress && (withTrash || !isTenantPart(fromAddress)) ? fromAddress : null;
    const current: SettingsPartId = addressed ?? "general";
    const [term, setTerm] = useState("");
    const [mark, setMark] = useState<string | null>(null);
    const [openTaskId, setOpenTaskId] = useState<string | null>(null);
    const [openEventId, setOpenEventId] = useState<string | null>(null);
    const [leaving, setLeaving] = useState<(() => void) | null>(null);
    const dirty = useRef(new Set<string>());

    const setDirty = useCallback((part: string, isDirty: boolean) => {
        if (isDirty) dirty.current.add(part);
        else dirty.current.delete(part);
    }, []);
    const frame = useMemo(() => ({ readOnly: !model.canManage, setDirty }), [model.canManage, setDirty]);

    // Closing the tab or reloading with unsaved changes asks the browser's own question.
    useEffect(() => {
        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            if (dirty.current.size > 0) event.preventDefault();
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }, []);

    // A task that runs shows how it ends without a reload.
    const running = model.tasks.some((task) => task.running) || model.configBackup.running;
    useVisibleInterval(readAgain, 3000, running);

    // The setting the search picked, marked for a moment once its part shows it.
    useEffect(() => {
        if (!mark) return;
        const frameId = requestAnimationFrame(() => {
            const element = document.querySelector<HTMLElement>(`[data-setting="${CSS.escape(mark)}"]`);
            if (!element) return;
            element.scrollIntoView({ block: "center", behavior: "smooth" });
            element.classList.add(...MARK);
            window.setTimeout(() => element.classList.remove(...MARK), 2000);
            setMark(null);
        });
        return () => cancelAnimationFrame(frameId);
    }, [mark, current]);

    const navigate = useCallback((part: SettingsPartId | null) => {
        const params = new URLSearchParams(searchParams.toString());
        params.delete("tab");
        if (part) params.set("part", part);
        else params.delete("part");
        const query = params.toString();
        router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }, [router, pathname, searchParams]);

    // Leaving a part with changes it has not saved asks first.
    const guarded = (go: () => void) => (dirty.current.has(current) ? setLeaving(() => go) : go());
    const open = (part: SettingsPartId) =>
        guarded(() => {
            setTerm("");
            if (part !== current || !addressed) navigate(part);
        });
    const pick = (entry: SettingEntry) =>
        guarded(() => {
            setTerm("");
            if (entry.id.startsWith("task:")) setOpenTaskId(entry.id.slice("task:".length));
            else if (entry.id.startsWith("event:")) setOpenEventId(entry.id.slice("event:".length));
            else if (entry.id !== entry.part) setMark(entry.id);
            if (entry.part !== current || !addressed) navigate(entry.part);
        });
    const clearOpenTask = useCallback(() => setOpenTaskId(null), []);
    const clearOpenEvent = useCallback(() => setOpenEventId(null), []);

    const groups = useMemo(() => settingsGroups(withTrash), [withTrash]);
    const index = useMemo(() => settingsIndex(model.tasks, model.notifications.events, withTrash), [model.tasks, model.notifications.events, withTrash]);
    const search = useMemo(() => searchSettings(index, term), [index, term]);
    const states = useMemo(() => partStates(model), [model]);
    const searching = term.trim().length > 0;

    if (isMobile === undefined) return <SettingsSkeleton />;

    const part = (() => {
        switch (current) {
            case "general": return <GeneralPart saved={model.general} />;
            case "tasks": return <TasksPart tasks={model.tasks} integrity={model.integrity} openTaskId={openTaskId} onOpened={clearOpenTask} onOpenPart={open} isPlatformAdmin={model.isPlatformAdmin} />;
            case "notifications": return <NotificationsPart model={model.notifications} openEventId={openEventId} onOpened={clearOpenEvent} />;
            case "retention": return <RetentionPart model={model.retention} />;
            case "database": return <DatabasePart info={model.database} isPlatformAdmin={model.isPlatformAdmin} />;
            case "config-backup": return <ConfigBackupPart model={model.configBackup} isPlatformAdmin={model.isPlatformAdmin} />;
            case "recently-deleted": return model.trash && <RecentlyDeletedFrame trash={model.trash} />;
            case "sign-in": return <SignInPart model={model.signIn} />;
            case "passwords": return <PasswordsPart saved={model.passwords} />;
            case "https": return <HttpsPart certificate={model.certificate} />;
            case "rate-limits": return <RateLimitsPart saved={model.rateLimits} />;
            case "privacy": return <PrivacyPart saved={model.privacy} viewerName={viewerName} />;
        }
    })();
    const results = <SettingsResults term={term} search={search} onPick={pick} />;

    return (
        <SettingsFrameContext.Provider value={frame}>
            {note && (
                <p className="flex items-start gap-2 rounded-lg border bg-card px-3 py-2.5 text-sm text-muted-foreground shadow-sm">
                    <Globe className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">{note}</span>
                </p>
            )}
            {isMobile ? (
                searching || !addressed ? (
                    <div className="space-y-4">
                        <SettingsSearchField value={term} onChange={setTerm} />
                        {searching ? <div className="overflow-clip rounded-xl border bg-card shadow-sm">{results}</div> : <SettingsPhoneList groups={groups} states={states} onOpen={open} />}
                    </div>
                ) : (
                    <div className="space-y-3">
                        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => guarded(() => navigate(null))}>
                            <ArrowLeft />
                            Settings
                        </Button>
                        <div className="flex min-h-[calc(100svh-9.25rem)] flex-col overflow-clip rounded-xl border bg-card text-card-foreground shadow-sm">{part}</div>
                    </div>
                )
            ) : (
                // As tall as the window at least, like a list, so a short part does not end halfway down.
                <div className="flex min-h-[calc(100svh-6.75rem)] min-w-0 overflow-clip rounded-xl border bg-card text-card-foreground shadow-sm">
                    <div className="shrink-0 border-r">
                        <div className={RAIL_STICKY}>
                            <SettingsNav groups={groups} label="Settings" current={current} states={states} term={term} onTermChange={setTerm} counts={searching ? search.counts : null} onOpen={open} />
                        </div>
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col">{searching ? results : part}</div>
                </div>
            )}

            <ConfirmDialog
                open={leaving !== null}
                onOpenChange={(next) => !next && setLeaving(null)}
                title="Leave without saving?"
                note="The changes are lost"
                description={`${partOf(current).label} holds changes that are not saved yet.`}
                tone="warning"
                confirmLabel="Discard and leave"
                onConfirm={() => {
                    const go = leaving;
                    dirty.current.delete(current);
                    setLeaving(null);
                    go?.();
                }}
            />
        </SettingsFrameContext.Provider>
    );
}
