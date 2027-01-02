import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/members";

const { call, change } = remoteActions<typeof actions>("tenant/members");

export const getTenantMembers = call("getTenantMembers");
export const setTenantMember = change("setTenantMember");
export const setPlatformAdmin = change("setPlatformAdmin");

export type { TenantMembersData } from "@/server/actions/tenant/members";
