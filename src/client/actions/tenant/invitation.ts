import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/invitation";

const { call, change } = remoteActions<typeof actions>("tenant/invitation");

export const createInvitation = change("createInvitation");
export const listInvitations = call("listInvitations");
export const revokeInvitation = change("revokeInvitation");
// The page leaves for the dashboard, which loads anew. Reading the page of the link again would show it as used.
export const acceptInvitation = call("acceptInvitation");
export const acceptInvitationWithNewAccount = call("acceptInvitationWithNewAccount");
