import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/backup/config-backup-settings";

const { change } = remoteActions<typeof actions>("backup/config-backup-settings");

export const saveConfigBackupSettingsAction = change("saveConfigBackupSettingsAction");
