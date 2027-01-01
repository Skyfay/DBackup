import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/settings";

const { change } = remoteActions<typeof actions>("settings/settings");

export const saveGeneralSettingsAction = change("saveGeneralSettingsAction");
export const saveSignInSettingsAction = change("saveSignInSettingsAction");
export const savePasswordSettingsAction = change("savePasswordSettingsAction");
