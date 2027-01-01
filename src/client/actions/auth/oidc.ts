import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/oidc";

const { call, change } = remoteActions<typeof actions>("auth/oidc");

export const checkSsoConnection = call("checkSsoConnection");
export const createSsoProvider = change("createSsoProvider");
export const updateSsoProvider = change("updateSsoProvider");
export const deleteSsoProvider = change("deleteSsoProvider");
export const toggleSsoProvider = change("toggleSsoProvider");

export type { CreateSsoProviderInput, UpdateSsoProviderInput } from "@/server/actions/auth/oidc";
