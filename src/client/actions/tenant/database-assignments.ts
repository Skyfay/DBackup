import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/tenant/database-assignments";

const { call, change } = remoteActions<typeof actions>("tenant/database-assignments");

export const getSourceAssignments = call("getSourceAssignments");
export const assignDatabases = change("assignDatabases");
export const addAssignmentRule = change("addAssignmentRule");
export const removeAssignmentRule = change("removeAssignmentRule");
export const getMoveTargets = call("getMoveTargets");
export const moveSharedDatabase = change("moveSharedDatabase");
export const setDatabaseOnDemand = change("setDatabaseOnDemand");
export const setRuleOnDemand = change("setRuleOnDemand");
export const getServerCustomers = call("getServerCustomers");
export const getCustomerDatabases = call("getCustomerDatabases");
