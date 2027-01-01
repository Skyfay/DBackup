import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/privacy-settings";

const { change } = remoteActions<typeof actions>("settings/privacy-settings");

export const savePrivacySettingsAction = change("savePrivacySettingsAction");
