import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/user";

const { call, change } = remoteActions<typeof actions>("auth/user");

export const createUser = change("createUser");
export const updateUserGroup = change("updateUserGroup");
export const deleteUser = change("deleteUser");
export const togglePasskeyTwoFactor = change("togglePasskeyTwoFactor");
export const updateOwnPassword = call("updateOwnPassword");
export const updateUser = change("updateUser");
export const updateUserPreferences = change("updateUserPreferences");
export const bulkDeleteUsers = change("bulkDeleteUsers");

export type { CreateUserInput } from "@/server/actions/auth/user";
