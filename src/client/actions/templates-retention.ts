import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/templates-retention";

const { call } = remoteActions<typeof actions>("templates-retention");

export const getRetentionPolicyTargets = call("getRetentionPolicyTargets");
