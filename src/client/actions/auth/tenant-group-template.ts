import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/auth/tenant-group-template";

const { call, change } = remoteActions<typeof actions>("auth/tenant-group-template");

export const previewTenantGroupTemplate = call("previewTenantGroupTemplate");
export const saveTenantGroupTemplate = change("saveTenantGroupTemplate");
export const deleteTenantGroupTemplate = change("deleteTenantGroupTemplate");
export const bulkDeleteTenantGroupTemplates = change("bulkDeleteTenantGroupTemplates");

export type { TenantGroupTemplateValues, TenantGroupPlan } from "@/server/actions/auth/tenant-group-template";
