import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/tenant-on-demand";

const { call, change } = remoteActions<typeof actions>("tenant/tenant-on-demand");

export const getTenantOnDemand = call("getTenantOnDemand");
export const setTenantOnDemand = change("setTenantOnDemand");
export const followTenantOnDemand = change("followTenantOnDemand");
