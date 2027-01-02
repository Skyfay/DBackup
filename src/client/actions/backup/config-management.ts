import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/backup/config-management";

const { call } = remoteActions<typeof actions>("backup/config-management");

export const restoreFromStorageAction = call("restoreFromStorageAction");
