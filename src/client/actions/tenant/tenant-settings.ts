import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/tenant-settings";

const { call, change } = remoteActions<typeof actions>("tenant/tenant-settings");

export const renameOwnTenant = change("renameOwnTenant");
export const saveTenantNotificationEventsAction = change("saveTenantNotificationEventsAction");
export const saveTenantDefaultChannelsAction = change("saveTenantDefaultChannelsAction");
export const sendTenantTestNotificationAction = call("sendTenantTestNotificationAction");
