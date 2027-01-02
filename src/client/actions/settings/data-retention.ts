import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/data-retention";

const { change } = remoteActions<typeof actions>("settings/data-retention");

export const saveDataRetentionAction = change("saveDataRetentionAction");
