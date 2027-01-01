import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/notification-settings";

const { call, change } = remoteActions<typeof actions>("settings/notification-settings");

export const saveNotificationEventsAction = change("saveNotificationEventsAction");
export const saveDefaultChannelsAction = change("saveDefaultChannelsAction");
export const sendTestNotificationAction = call("sendTestNotificationAction");
