import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/storage/lock";

const { change } = remoteActions<typeof actions>("storage/lock");

export const lockBackup = change("lockBackup");
