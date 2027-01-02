import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/storage/storage-alerts";

const { call } = remoteActions<typeof actions>("storage/storage-alerts");

export const updateStorageAlertSettings = call("updateStorageAlertSettings");
export const updateStorageAlertsOfMany = call("updateStorageAlertsOfMany");
