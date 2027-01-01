import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/backup/encryption";

const { call, change } = remoteActions<typeof actions>("backup/encryption");

export const getEncryptionProfiles = call("getEncryptionProfiles");
export const getPlatformEncryptionProfiles = call("getPlatformEncryptionProfiles");
export const revealMasterKey = call("revealMasterKey");
export const inspectEncryptionKey = call("inspectEncryptionKey");
export const createEncryptionProfile = change("createEncryptionProfile");
export const importEncryptionProfile = change("importEncryptionProfile");
export const updateEncryptionProfile = change("updateEncryptionProfile");
export const deleteEncryptionProfile = change("deleteEncryptionProfile");
export const recoverEncryptionKeyAction = change("recoverEncryptionKeyAction");
export const bulkDeleteEncryptionProfiles = change("bulkDeleteEncryptionProfiles");
