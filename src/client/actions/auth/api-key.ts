import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/api-key";

const { change } = remoteActions<typeof actions>("auth/api-key");

export const createApiKey = change("createApiKey");
export const updateApiKey = change("updateApiKey");
export const deleteApiKey = change("deleteApiKey");
export const toggleApiKey = change("toggleApiKey");
export const rotateApiKey = change("rotateApiKey");
export const bulkDeleteApiKeys = change("bulkDeleteApiKeys");
export const bulkToggleApiKeys = change("bulkToggleApiKeys");

export type { CreateApiKeyFormValues, UpdateApiKeyFormValues } from "@/server/actions/auth/api-key";
