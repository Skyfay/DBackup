import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/system-tasks";

const { change } = remoteActions<typeof actions>("settings/system-tasks");

export const saveSystemTaskAction = change("saveSystemTaskAction");
export const runSystemTaskAction = change("runSystemTaskAction");
