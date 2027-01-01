import { fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { AUDIT_AREAS } from "@/lib/core/audit-areas";
import { AUDIT_ACTIONS } from "@/lib/core/audit-types";
import { AUDIT_MAX_PAGE_SIZE, type AuditFilter } from "./audit-query";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const areaIds = AUDIT_AREAS.map((area) => area.id) as [string, ...string[]];
const actions = Object.values(AUDIT_ACTIONS) as [string, ...string[]];

/**
 * The filters of the Audit log tab in a query: `who`, `area` and `action` may repeat, `quick`,
 * `period` and `search` once, `record` as `<RESOURCE>:<id>`, a range of days from the timeline as
 * `fromDay` and `toDay` in the time zone `tz`, and `tenant` may repeat for the Tenant filter of All
 * tenants.
 */
export const AuditFilterSchema = z.object({
    who: z.array(z.string().min(1).max(300)).max(200),
    area: z.array(z.enum(areaIds)).max(areaIds.length),
    action: z.array(z.enum(actions)).max(actions.length),
    quick: z.enum(["all", "changes", "signins", "sensitive"]).default("all"),
    period: z.enum(["24h", "7d", "30d", "90d", "all"]).default("30d"),
    search: z.string().max(200).optional(),
    record: z.string().max(300).regex(/^[A-Z_]+:.+$/).optional(),
    fromDay: z.string().regex(DAY).optional(),
    toDay: z.string().regex(DAY).optional(),
    tz: z.string().max(64).optional(),
    tenant: z.array(z.string().min(1).max(200)).max(500),
});

/** The filters with the page of the list. */
export const AuditQuerySchema = AuditFilterSchema.extend({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(AUDIT_MAX_PAGE_SIZE).default(25),
});

/** A time zone the runtime knows, else UTC. */
export function timeZoneOr(value: string | undefined): string {
    if (!value) return "UTC";
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: value });
        return value;
    } catch {
        return "UTC";
    }
}

const nextDay = (day: string) => {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
};

/** What the list, the timeline and the export filter by, from a query that fits `AuditFilterSchema`. */
export function auditFilterOf(query: z.output<typeof AuditFilterSchema>): AuditFilter {
    const { who, area, action, quick, period, search, record, fromDay, toDay, tz, tenant } = query;
    const zone = timeZoneOr(tz);
    const at = record?.indexOf(":") ?? -1;
    return {
        who,
        areas: area,
        actions: action,
        quick,
        period,
        search,
        record: record && at > 0 ? { resource: record.slice(0, at), resourceId: record.slice(at + 1) } : null,
        ...(tenant.length > 0 ? { tenants: tenant } : {}),
        ...(fromDay ? { from: fromZonedTime(`${fromDay}T00:00:00`, zone) } : {}),
        ...(toDay ? { to: fromZonedTime(`${nextDay(toDay)}T00:00:00`, zone) } : {}),
    };
}
