import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/templates-bulk";

const { change } = remoteActions<typeof actions>("templates-bulk");

export const bulkDeleteRetentionPolicies = change("bulkDeleteRetentionPolicies");
export const bulkDeleteNamingTemplates = change("bulkDeleteNamingTemplates");
export const bulkDeleteSchedulePresets = change("bulkDeleteSchedulePresets");
export const bulkDeleteNotificationTemplates = change("bulkDeleteNotificationTemplates");
export const bulkDeleteExcludePatternPresets = change("bulkDeleteExcludePatternPresets");
