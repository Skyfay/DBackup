import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/adapter/ssh-host-key";

const { change } = remoteActions<typeof actions>("adapter/ssh-host-key");

export const trustSshHostKey = change("trustSshHostKey");
export const forgetSshHostKey = change("forgetSshHostKey");
