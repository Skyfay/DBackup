"use client";

import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { HEALTH_INTERVAL_CHOICES } from "@/lib/core/health-pacing";

/** The value of the select for a connection that follows the setting under General. */
const FOLLOWS = "general";

function intervalText(minutes: number): string {
    if (minutes === 1) return "Every minute";
    if (minutes % 60 !== 0) return `Every ${minutes} minutes`;
    const hours = minutes / 60;
    return hours === 1 ? "Every hour" : `Every ${hours} hours`;
}

/**
 * How often the health check looks at this connection while it answers, its own interval or the one
 * of Settings > General. A connection that failed its last check is checked every minute either way.
 */
export function HealthIntervalField({ value, onChange, what }: { value: number | null; onChange: (minutes: number | null) => void; what: string }) {
    const id = useId();
    const choices: number[] = value === null || (HEALTH_INTERVAL_CHOICES as readonly number[]).includes(value)
        ? [...HEALTH_INTERVAL_CHOICES]
        : [...HEALTH_INTERVAL_CHOICES, value].sort((a, b) => a - b);

    return (
        <div className="space-y-2">
            <Label htmlFor={id}>Health checks</Label>
            <Select value={value === null ? FOLLOWS : String(value)} onValueChange={(next) => onChange(next === FOLLOWS ? null : Number(next))}>
                <SelectTrigger id={id} className="w-full sm:w-64">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value={FOLLOWS}>Like Settings &gt; General</SelectItem>
                    {choices.map((minutes) => (
                        <SelectItem key={minutes} value={String(minutes)}>
                            {intervalText(minutes)}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
                How often this {what} is checked while it answers. After a failed check it is checked every minute until it answers again. Over SSH every check is a login on the server.
            </p>
        </div>
    );
}
