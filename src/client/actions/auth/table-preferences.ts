import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/table-preferences";

const { call, change } = remoteActions<typeof actions>("auth/table-preferences");

export const saveTableLayout = call("saveTableLayout");
export const saveViewLayout = call("saveViewLayout");
export const saveTableDefaults = change("saveTableDefaults");
