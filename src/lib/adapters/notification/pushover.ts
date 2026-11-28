import { NotificationAdapter } from "@/lib/core/interfaces";
import { PushoverSchema, PushoverConfig } from "@/lib/adapters/definitions";
import type { NotificationAction } from "@/lib/notifications/types";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { escapeHtml } from "./escape";

const log = logger.child({ adapter: "pushover" });

const PUSHOVER_API = "https://api.pushover.net/1/messages.json";

/** The limits of the API. A longer value is refused with a 400, so the notification would not go out. */
const MAX_TITLE = 250;
const MAX_MESSAGE = 1024;
const MAX_URL = 512;
const MAX_URL_TITLE = 100;

type Priority = PushoverConfig["priority"] | PushoverConfig["failurePriority"];

/**
 * Pushover priorities:
 * - -2 lowest: no notification, only in the app
 * - -1 low: no sound or vibration
 * -  0 normal
 * -  1 high: bypasses the quiet hours of the user
 * -  2 emergency: repeats every `retry` seconds until acknowledged or `expire` passes
 */
const PRIORITY: Record<Priority, number> = { lowest: -2, low: -1, normal: 0, high: 1, emergency: 2 };

/** A test is low, a failure takes the failure priority, everything else the default one. */
export function resolvePriority(config: Pick<PushoverConfig, "priority" | "failurePriority">, context?: { success?: boolean; eventType?: string }): number {
    if (context?.eventType === "test") return PRIORITY.low;
    if (context?.success === false) return PRIORITY[config.failurePriority ?? "high"];
    return PRIORITY[config.priority ?? "normal"];
}

function shorten(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * The body, sent with `html=1`. Every text is escaped, so the name of a job or a tenant never becomes
 * a link or markup. Lines that do not fit into the limit of the API are left out from the end, so a
 * tag or an entity is never cut in half.
 */
export function buildHtmlMessage(message: string, context?: any): string {
    const lines: string[] = [escapeHtml(shorten(message, MAX_MESSAGE - 100))];

    if (context?.fields?.length) {
        lines.push("");
        for (const field of context.fields) {
            lines.push(`<b>${escapeHtml(`${field.name}:`)}</b> ${escapeHtml(field.value || "-")}`);
        }
    }

    let text = lines.join("\n");
    while (text.length > MAX_MESSAGE && lines.length > 1) {
        lines.pop();
        text = `${lines.join("\n")}\n…`;
    }
    return text;
}

/** The first link of the payload as an address from outside, or null without one or without an address of the instance. */
function deepLink(context?: any): { url: string; title: string } | null {
    const action: NotificationAction | undefined = context?.actions?.[0];
    if (!action?.href) return null;
    const baseUrl: string | null = context?.brand?.baseUrl ?? null;
    const url = /^https?:\/\//i.test(action.href)
        ? action.href
        : baseUrl ? `${baseUrl}${action.href.startsWith("/") ? "" : "/"}${action.href}` : null;
    if (!url || url.length > MAX_URL) return null;
    return { url, title: shorten(action.label, MAX_URL_TITLE) };
}

/** The form fields of one message. */
function messageBody(config: PushoverConfig, fields: { title: string; message: string; priority: number; link?: { url: string; title: string } | null }): URLSearchParams {
    const body = new URLSearchParams({
        token: config.appToken,
        user: config.userKey,
        title: shorten(fields.title, MAX_TITLE),
        message: fields.message,
        html: "1",
        priority: String(fields.priority),
    });
    if (config.device?.trim()) body.set("device", config.device.replace(/\s+/g, ""));
    if (config.sound?.trim()) body.set("sound", config.sound.trim());
    if (fields.link) {
        body.set("url", fields.link.url);
        body.set("url_title", fields.link.title);
    }
    if (fields.priority === PRIORITY.emergency) {
        body.set("retry", String(config.retry ?? 60));
        body.set("expire", String(config.expire ?? 3600));
    }
    return body;
}

/** What Pushover said about a refused message, from the `errors` of its answer. */
async function refusal(response: Response): Promise<string> {
    const answer = await response.json().catch(() => null);
    const errors = Array.isArray(answer?.errors) ? answer.errors.filter((e: unknown) => typeof e === "string") : [];
    return errors.length ? errors.join(", ") : response.statusText;
}

async function post(body: URLSearchParams): Promise<Response> {
    return fetch(PUSHOVER_API, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
    });
}

export const PushoverAdapter: NotificationAdapter = {
    id: "pushover",
    type: "notification",
    name: "Pushover",
    configSchema: PushoverSchema,
    // The API token comes from a TOKEN profile, the resolver writes it to `appToken`.
    // The user key stays in the config and is a sensitive key.
    credentials: { primary: "TOKEN" },

    async test(config: PushoverConfig): Promise<{ success: boolean; message: string }> {
        try {
            const response = await post(messageBody(config, {
                title: "DBackup Connection Test",
                message: "This is a test notification to verify your Pushover configuration.",
                priority: PRIORITY.low,
            }));

            if (response.ok) {
                return { success: true, message: "Test notification sent successfully!" };
            }
            return { success: false, message: `Pushover returned ${response.status}: ${await refusal(response)}` };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            return { success: false, message: message || "Failed to connect to Pushover" };
        }
    },

    async send(config: PushoverConfig, message: string, context?: any): Promise<boolean> {
        try {
            const response = await post(messageBody(config, {
                title: context?.title || "DBackup Notification",
                message: buildHtmlMessage(message, context),
                priority: resolvePriority(config, context),
                link: deepLink(context),
            }));

            if (!response.ok) {
                log.warn("Pushover notification failed", { status: response.status, errors: await refusal(response) });
                return false;
            }

            return true;
        } catch (error) {
            log.error("Pushover notification error", {}, wrapError(error));
            return false;
        }
    },
};
