import { z } from "zod";

import { moment, object } from "../describe";

export const SearchHit = object({
    kind: z.enum(["job", "backups", "connection", "database", "run", "user", "group", "apiKey", "template", "key", "credential"]),
    id: z.string().optional(),
    name: z.string(),
    jobId: z.string().optional(),
    serverId: z.string().optional(),
    serverName: z.string().optional(),
    adapterId: z.string().nullish(),
    enabled: z.boolean().optional(),
    schedule: z.string().optional(),
    lastStatus: z.string().nullish(),
    type: z.string().optional().describe("The type of a connection (`database`, `storage`, `notification`) or of a saved login"),
    storageRole: z.string().nullish(),
    status: z.string().optional(),
    sizeInBytes: z.int().nullish(),
    startedAt: moment().optional(),
    email: z.string().optional(),
    group: z.string().nullish(),
    people: z.int().optional(),
    prefix: z.string().optional(),
    owner: z.string().optional(),
    expired: z.boolean().optional(),
    template: z.enum(["retention", "notifications", "naming", "schedules", "excludes"]).optional(),
    detail: z.string().nullish().describe("The pattern of a naming template, the cron of a schedule, the description of the others"),
    jobs: z.int().optional().describe("How many jobs use the encryption key"),
    tenantId: z.string().optional(),
    tenants: z.int().optional(),
}).meta({ id: "SearchHit", description: `
    One record the search found. \`kind\` says which, and the other fields depend on it:

    - \`job\`: \`id\`, \`name\`, \`enabled\`, \`schedule\`, \`adapterId\`, \`lastStatus\`
    - \`backups\`: \`jobId\`, \`name\`, the backups of one job
    - \`connection\`: \`id\`, \`name\`, \`adapterId\`, \`type\`, \`storageRole\`, \`status\`
    - \`database\`: \`serverId\`, \`serverName\`, \`adapterId\`, \`name\`, \`sizeInBytes\`
    - \`run\`: \`id\`, \`name\`, \`status\`, \`startedAt\`, \`adapterId\`
    - \`user\`: \`id\`, \`name\`, \`email\`, \`group\`
    - \`group\`: \`id\`, \`name\`, \`people\`
    - \`apiKey\`: \`id\`, \`name\`, \`prefix\`, \`owner\`, \`enabled\`, \`expired\`
    - \`template\`: \`id\`, \`name\`, \`template\`, \`detail\`
    - \`key\`: \`id\`, \`name\`, \`jobs\`, an encryption key
    - \`credential\`: \`id\`, \`name\`, \`type\`, a saved login
` });
