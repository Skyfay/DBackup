import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/trash";

const { change } = remoteActions<typeof actions>("settings/trash");

export const restoreDeletedAction = change("restoreDeletedAction");
export const undoDeleteAction = change("undoDeleteAction");
export const purgeDeletedAction = change("purgeDeletedAction");

export type { TrashActionResult } from "@/server/actions/settings/trash";
