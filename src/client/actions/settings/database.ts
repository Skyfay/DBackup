import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/database";

const { change } = remoteActions<typeof actions>("settings/database");

export const vacuumDatabaseAction = change("vacuumDatabaseAction");
