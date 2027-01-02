import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/shared-databases";

const { call } = remoteActions<typeof actions>("tenant/shared-databases");

export const getSharedOverview = call("getSharedOverview");
export const downloadSharedBackup = call("downloadSharedBackup");
export const restoreSharedDatabase = call("restoreSharedDatabase");
export const backUpSharedDatabase = call("backUpSharedDatabase");
export const getSharedBackupRun = call("getSharedBackupRun");
