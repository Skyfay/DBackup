import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/group";

const { change } = remoteActions<typeof actions>("auth/group");

export const createGroup = change("createGroup");
export const updateGroup = change("updateGroup");
export const deleteGroup = change("deleteGroup");
export const bulkDeleteGroups = change("bulkDeleteGroups");
export const moveUsersToGroup = change("moveUsersToGroup");

export type { GroupFormValues } from "@/server/actions/auth/group";
