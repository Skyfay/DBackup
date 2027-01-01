import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/connection-share";

const { call, change } = remoteActions<typeof actions>("tenant/connection-share");

export const getConnectionShare = call("getConnectionShare");
export const previewShareLoss = call("previewShareLoss");
export const saveConnectionShare = change("saveConnectionShare");
export const stopSharingWith = change("stopSharingWith");
export const deleteSharedBackups = change("deleteSharedBackups");
export const setChannelRecipients = change("setChannelRecipients");
export const testChannelRecipients = call("testChannelRecipients");
