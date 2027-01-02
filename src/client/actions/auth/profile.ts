import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/profile";

const { change } = remoteActions<typeof actions>("auth/profile");

export const saveProfileAccountAction = change("saveProfileAccountAction");
export const saveProfileDatesAction = change("saveProfileDatesAction");
export const saveTaskColorsAction = change("saveTaskColorsAction");
