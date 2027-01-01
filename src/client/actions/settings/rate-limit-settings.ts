import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/rate-limit-settings";

const { change } = remoteActions<typeof actions>("settings/rate-limit-settings");

export const updateRateLimitSettings = change("updateRateLimitSettings");

export type { RateLimitFormData } from "@/server/actions/settings/rate-limit-settings";
