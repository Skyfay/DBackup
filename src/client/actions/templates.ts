import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/templates";

const { call, change } = remoteActions<typeof actions>("templates");

export const getRetentionPolicies = call("getRetentionPolicies");
export const createRetentionPolicy = change("createRetentionPolicy");
export const updateRetentionPolicy = change("updateRetentionPolicy");
export const deleteRetentionPolicy = change("deleteRetentionPolicy");
export const setDefaultRetentionPolicy = change("setDefaultRetentionPolicy");
export const getNamingTemplates = call("getNamingTemplates");
export const createNamingTemplate = change("createNamingTemplate");
export const updateNamingTemplate = change("updateNamingTemplate");
export const deleteNamingTemplate = change("deleteNamingTemplate");
export const getSchedulePresets = call("getSchedulePresets");
export const createSchedulePreset = change("createSchedulePreset");
export const updateSchedulePreset = change("updateSchedulePreset");
export const deleteSchedulePreset = change("deleteSchedulePreset");
export const getNotificationTemplates = call("getNotificationTemplates");
export const createNotificationTemplate = change("createNotificationTemplate");
export const updateNotificationTemplate = change("updateNotificationTemplate");
export const deleteNotificationTemplate = change("deleteNotificationTemplate");
export const setDefaultNotificationTemplate = change("setDefaultNotificationTemplate");
export const unsetDefaultNotificationTemplate = change("unsetDefaultNotificationTemplate");
export const getExcludePatternPresets = call("getExcludePatternPresets");
export const createExcludePatternPreset = change("createExcludePatternPreset");
export const updateExcludePatternPreset = change("updateExcludePatternPreset");
export const deleteExcludePatternPreset = change("deleteExcludePatternPreset");
