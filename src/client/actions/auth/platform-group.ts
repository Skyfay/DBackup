import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/platform-group";

const { change } = remoteActions<typeof actions>("auth/platform-group");

export const createPlatformGroup = change("createPlatformGroup");
export const updatePlatformGroup = change("updatePlatformGroup");
export const bulkDeletePlatformGroups = change("bulkDeletePlatformGroups");
export const deletePlatformGroup = change("deletePlatformGroup");
export const setUserPlatformGroup = change("setUserPlatformGroup");
export const createPlatformUser = change("createPlatformUser");

export type { PlatformGroupFormValues, PlatformGroupChoiceInput, PlatformUserInput } from "@/server/actions/auth/platform-group";
