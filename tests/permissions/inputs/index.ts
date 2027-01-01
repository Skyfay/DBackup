import type { EntryPoint } from "../inventory";
import { G, POISON } from "../../unit/tenant/tenant-sweep";
import { account } from "./account";
import { backups } from "./backups";
import { connections } from "./connections";
import { jobs } from "./jobs";
import { people } from "./people";
import { platform } from "./platform";
import { settings } from "./settings";
import { sharing } from "./sharing";
import { isInput, type Input, type Inputs } from "./types";
import { vault } from "./vault";

const own = <T>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll("globex", "acme")) as T;
const A = own(G);
const FIELDS = own(POISON);

/** Inputs written by hand, for the entry points the generated ones do not get far with. */
export const INPUTS: Inputs = { ...connections, ...jobs, ...backups, ...vault, ...people, ...account, ...sharing, ...platform, ...settings };

/** The record a route names in its path, by the first part of the path. */
const RECORDS: Record<string, string> = {
    adapters: A.source, "api-keys": A.apikey, audit: A.audit, avatar: A.user, credentials: A.credential, databases: A.source,
    executions: A.execution, groups: A.group, history: A.execution, jobs: A.job, "notification-logs": A.notification,
    storage: A.storage, tenants: A.tenant, users: A.user,
};

/** An input made from the path of a route: a record of Acme, and a body that names one of every kind. */
function generated(entry: EntryPoint): Input {
    if (entry.kind === "action") return { args: () => [] };
    const record = RECORDS[entry.route.split("/")[0]] ?? A.job;
    const names = [...entry.route.matchAll(/\[(\.\.\.)?(\w+)\]/g)];
    return {
        params: Object.fromEntries(names.map(([, all, name]) => [name, all ? [record] : record])),
        query: Object.fromEntries(Object.entries(FIELDS).map(([key, value]) => [key, [value].flat().join(",")])),
        body: FIELDS,
    };
}

/** What an entry point is called with in one case of its row. */
export function inputOf(entry: EntryPoint, variant: string): Input {
    const given = INPUTS[entry.key];
    if (!given) return generated(entry);
    const input = isInput(given) ? given : (given as Record<string, Input>)[variant];
    return { ...generated(entry), ...input } as Input;
}
