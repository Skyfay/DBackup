import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/tenant";

const { call, change } = remoteActions<typeof actions>("tenant/tenant");

export const switchTenant = change("switchTenant");
export const getTenantSummaries = call("getTenantSummaries");
export const createTenant = change("createTenant");
export const setTenantSharing = change("setTenantSharing");
export const setTenantAllowances = change("setTenantAllowances");
export const setTenantNetwork = change("setTenantNetwork");
export const renameTenant = change("renameTenant");
export const deleteTenant = change("deleteTenant");
export const bulkDeleteTenants = change("bulkDeleteTenants");
