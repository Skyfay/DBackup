import { DEFAULT_TASK_COLORS } from "@/lib/core/task-colors";
import { DATE_FORMAT_VALUES, TIME_FORMAT_VALUES } from "@/lib/core/profile-formats";
import { PNG } from "../extras";
import { PASSWORD } from "./people";
import type { Inputs } from "./types";

const call = (...args: unknown[]) => ({ args: () => args });
/** A form with a picture in every field a route reads one from. */
export function pictureForm(): FormData {
    const form = new FormData();
    for (const field of ["file", "image", "logo", "avatar"]) form.append(field, new File([PNG], "probe.png", { type: "image/png" }));
    return form;
}

export const account: Inputs = {
    "POST /api/login/provider": { body: { domain: "acme.example" } },
    "POST /api/settings/login-image": { body: pictureForm() },
    "POST /api/user/avatar": { body: pictureForm() },
    "auth/profile.ts saveProfileAccountAction": {
        name: { args: ({ userId }) => [{ name: "Another name", email: `${userId}@acme.example` }] },
        email: { args: ({ userId }) => [{ name: userId, email: "another@acme.example" }] },
    },
    "auth/profile.ts saveProfileDatesAction": call({ timezone: "Europe/Zurich", dateFormat: DATE_FORMAT_VALUES[0], timeFormat: TIME_FORMAT_VALUES[0] }),
    "auth/profile.ts saveTaskColorsAction": call(DEFAULT_TASK_COLORS),
    "auth/sso-connections.ts initiateSsoConnect": call("free-provider"),
    "auth/sso-connections.ts unlinkMySsoAccount": { args: ({ userId }) => ["provider", `${userId}-provider`] },
    "auth/table-preferences.ts saveTableDefaults": call({ pageSize: 20, density: "compact" }),
    "auth/table-preferences.ts saveTableLayout": call("connections.databases", null),
    "auth/table-preferences.ts saveViewLayout": call("connections", "table"),
    "auth/user.ts updateOwnPassword": call(PASSWORD, `${PASSWORD}2`),
    "auth/user.ts updateUserPreferences": {
        own: { args: ({ userId }) => [userId, { autoRedirectOnJobStart: true }] },
        other: call("member", { autoRedirectOnJobStart: true }),
    },
};
