"use client";

import { saveGeneralSettingsAction } from "@/app/actions/settings/settings";
import { SwitchList, SwitchRow } from "@/components/adapter/setting-switches";
import { Input } from "@/components/ui/input";
import { NumberStepper } from "@/components/ui/number-stepper";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DEFAULT_HEALTHY_INTERVAL_MINUTES, HEALTH_INTERVAL_CHOICES } from "@/lib/core/health-pacing";
import type { GeneralSettings } from "@/services/system/settings-types";
import { Field, PartFrame, SaveBar, useSettingsFrame, usePartSave, usePartValues } from "./settings-frame";
import { MAX_RUN_CHOICES, STUCK_CHOICES, changesOf, minutesText, withSaved, zoneExample } from "./settings-values";
import { TimezoneField } from "./timezone-field";

export const MAX_RUNS = 10;

/** The words of the save bar for this part. */
export const GENERAL_FIELDS = {
    instanceName: { label: "Name" },
    timezone: { label: "Time zone" },
    maxConcurrentJobs: { label: "Runs at the same time" },
    stuckTimeoutMinutes: { label: "Fail a run that stops reporting after", show: minutesText },
    maxRunMinutes: { label: "Fail a run that takes longer than", show: (minutes: number) => (minutes === 0 ? "No limit" : minutesText(minutes)) },
    checkForUpdates: { label: "Look for new versions" },
    showQuickSetup: { label: "Show Quick Setup in the sidebar" },
    healthyCheckMinutes: { label: "Check healthy connections every", show: minutesText },
    healthCheckSpread: { label: "Spread the health checks over the minute" },
    healthCheckWindowStart: { label: "Health checks start from second", show: (second: number) => String(second) },
    healthCheckWindowEnd: { label: "Health checks start until second", show: (second: number) => String(second) },
} as const;

/** The name of the instance, the clock of the scheduler, how many runs start at once and two switches. */
export function GeneralPart({ saved }: { saved: GeneralSettings }) {
    const { readOnly } = useSettingsFrame();
    const form = usePartValues("general", saved);
    const save = usePartSave("general");
    const { values, set } = form;
    const name = values.instanceName.trim();

    return (
        <>
            <PartFrame part="general">
                <fieldset disabled={readOnly} className="min-w-0 space-y-6">
                    <Field label="Name" setting="general.name" hint={name ? `The sidebar shows ${name} on top, the browser tab reads DBackup | ${name}.` : "Empty shows DBackup on top of the sidebar and alone in the browser tab."} error={save.errorOf("instanceName")}>
                        {(id) => (
                            <Input id={id} value={values.instanceName} maxLength={50} placeholder="Like Production" className="max-w-md" onChange={(event) => set("instanceName", event.target.value)} />
                        )}
                    </Field>

                    <Field label="Time zone" setting="general.timezone" hint={`Schedules, file names, the retention and the dashboard follow it. ${zoneExample(values.timezone)}`} error={save.errorOf("timezone")}>
                        {(id) => <TimezoneField id={id} value={values.timezone} onChange={(zone) => set("timezone", zone)} disabled={readOnly} />}
                    </Field>

                    <div className="space-y-2">
                        <div className="grid gap-6 sm:grid-cols-[auto_1fr]">
                            <Field label="Runs at the same time" setting="general.runs">
                                {(id) => (
                                    <NumberStepper
                                        id={id}
                                        value={values.maxConcurrentJobs}
                                        onValueChange={(count) => set("maxConcurrentJobs", count)}
                                        min={1}
                                        max={MAX_RUNS}
                                        decrementLabel="Fewer runs"
                                        incrementLabel="More runs"
                                        disabled={readOnly}
                                    />
                                )}
                            </Field>
                            <Field label="Fail a run that stops reporting after" setting="general.stuck">
                                {(id) => (
                                    <Select value={String(values.stuckTimeoutMinutes)} onValueChange={(minutes) => set("stuckTimeoutMinutes", Number(minutes))} disabled={readOnly}>
                                        <SelectTrigger id={id} className="w-full sm:w-56">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {withSaved(STUCK_CHOICES, values.stuckTimeoutMinutes).map((minutes) => (
                                                <SelectItem key={minutes} value={String(minutes)}>
                                                    {minutesText(minutes)}
                                                    {minutes === 360 ? " (default)" : ""}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                            </Field>
                            <Field label="Fail a run that takes longer than" setting="general.max-run">
                                {(id) => (
                                    <Select value={String(values.maxRunMinutes)} onValueChange={(minutes) => set("maxRunMinutes", Number(minutes))} disabled={readOnly}>
                                        <SelectTrigger id={id} className="w-full sm:w-56">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {withSaved(MAX_RUN_CHOICES, values.maxRunMinutes).map((minutes) => (
                                                <SelectItem key={minutes} value={String(minutes)}>
                                                    {minutes === 0 ? "No limit" : minutesText(minutes)}
                                                    {minutes === 1440 ? " (default)" : ""}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                            </Field>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            Backups wait for a free run, and a run that stopped reporting holds its run until it fails. A backup that still reports but takes longer than the longest a run may take fails as well, so a slow source cannot hold the runs of everyone else. A restore or an integrity check takes no run and is never cut short for its length. The system task Stuck run watchdog follows both times, Never and No limit turn them off.
                        </p>
                    </div>

                    <SwitchList>
                        <div data-setting="general.updates">
                            <SwitchRow
                                title="Look for new versions"
                                description="DBackup asks GitHub for its newest release, marks it on the right of the header and reports it once a day. The system task Check for updates follows this switch."
                                checked={values.checkForUpdates}
                                onCheckedChange={(checked) => set("checkForUpdates", checked)}
                            />
                        </div>
                        <div data-setting="general.quick-setup">
                            <SwitchRow
                                title="Show Quick Setup in the sidebar"
                                description="It shows by itself while no database is set up."
                                checked={values.showQuickSetup}
                                onCheckedChange={(checked) => set("showQuickSetup", checked)}
                            />
                        </div>
                    </SwitchList>

                    <div className="space-y-4 border-t pt-6">
                        <div>
                            <h3 className="text-sm font-semibold">Health checks</h3>
                            <p className="text-xs text-muted-foreground">How often DBackup checks that every source and destination answers, and at which second of the minute.</p>
                        </div>
                        <div className="space-y-2">
                            <div className="grid gap-6 sm:grid-cols-[auto_auto_1fr]">
                                <Field label="Check healthy connections every" setting="general.health-interval">
                                    {(id) => (
                                        <Select value={String(values.healthyCheckMinutes)} onValueChange={(minutes) => set("healthyCheckMinutes", Number(minutes))} disabled={readOnly}>
                                            <SelectTrigger id={id} className="w-full sm:w-56">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {withSaved(HEALTH_INTERVAL_CHOICES, values.healthyCheckMinutes).map((minutes) => (
                                                    <SelectItem key={minutes} value={String(minutes)}>
                                                        {minutes === 1 ? "1 minute" : minutesText(minutes)}
                                                        {minutes === DEFAULT_HEALTHY_INTERVAL_MINUTES ? " (default)" : ""}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    )}
                                </Field>
                                <Field label="From second" setting="general.health-window" error={save.errorOf("healthCheckWindowStart")}>
                                    {(id) => (
                                        <NumberStepper
                                            id={id}
                                            value={values.healthCheckWindowStart}
                                            onValueChange={(second) => set("healthCheckWindowStart", second)}
                                            min={0}
                                            max={values.healthCheckWindowEnd}
                                            decrementLabel="Earlier start"
                                            incrementLabel="Later start"
                                            disabled={readOnly || !values.healthCheckSpread}
                                        />
                                    )}
                                </Field>
                                <Field label="Until second" setting="general.health-window-end" error={save.errorOf("healthCheckWindowEnd")}>
                                    {(id) => (
                                        <NumberStepper
                                            id={id}
                                            value={values.healthCheckWindowEnd}
                                            onValueChange={(second) => set("healthCheckWindowEnd", second)}
                                            min={values.healthCheckWindowStart}
                                            max={59}
                                            decrementLabel="Earlier end"
                                            incrementLabel="Later end"
                                            disabled={readOnly || !values.healthCheckSpread}
                                        />
                                    )}
                                </Field>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                A connection that failed its last check is checked every minute until it answers again, and a connection can set an interval of its own. Every check over SSH is a login on that server, so a longer interval means fewer logins there.
                            </p>
                            <SwitchList>
                                <div data-setting="general.health-spread">
                                    <SwitchRow
                                        title="Spread the health checks over the minute"
                                        description={`Each connection is checked at a second of its own between second ${values.healthCheckWindowStart} and ${values.healthCheckWindowEnd}, the same every time. This keeps the logins of SSH checks away from cron jobs, which start at second 0. Off, every check starts at the full minute.`}
                                        checked={values.healthCheckSpread}
                                        onCheckedChange={(checked) => set("healthCheckSpread", checked)}
                                    />
                                </div>
                            </SwitchList>
                        </div>
                    </div>
                </fieldset>
            </PartFrame>
            <SaveBar
                changes={changesOf(form.base, values, GENERAL_FIELDS)}
                saving={save.saving}
                onDiscard={() => {
                    form.discard();
                    save.clearProblem();
                }}
                onSave={() => save.run(() => saveGeneralSettingsAction(values), form.commit)}
            />
        </>
    );
}
