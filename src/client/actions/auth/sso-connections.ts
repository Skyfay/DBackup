import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/sso-connections";

const { call, change } = remoteActions<typeof actions>("auth/sso-connections");

export const getMySsoConnections = call("getMySsoConnections");
export const unlinkMySsoAccount = change("unlinkMySsoAccount");
export const initiateSsoConnect = call("initiateSsoConnect");

export type { ConnectableProvider, SsoConnection } from "@/server/actions/auth/sso-connections";
