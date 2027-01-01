import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/invitation";

const { call, change } = remoteActions<typeof actions>("tenant/invitation");

export const createInvitation = change("createInvitation");
export const listInvitations = call("listInvitations");
export const revokeInvitation = change("revokeInvitation");
export const previewInvitation = call("previewInvitation");
export const acceptInvitation = change("acceptInvitation");
export const acceptInvitationWithNewAccount = call("acceptInvitationWithNewAccount");
