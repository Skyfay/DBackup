import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/user-security";

const { change } = remoteActions<typeof actions>("auth/user-security");

export const setUserPassword = change("setUserPassword");
export const resetUserTwoFactor = change("resetUserTwoFactor");
export const revokeUserSession = change("revokeUserSession");
export const revokeUserSessions = change("revokeUserSessions");
