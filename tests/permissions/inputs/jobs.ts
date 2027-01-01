import type { Inputs } from "./types";

const job = {
    name: "Probe", schedule: "0 4 * * *", sourceId: "acme-source", databases: [], enabled: true, encryptionProfileId: null, compression: "NONE",
    destinations: [{ configId: "acme-nas", priority: 0, retention: { mode: "NONE" } }], notificationIds: [],
};
const bulk = (action: string, permanently = false) => ({ body: { action, ids: ["acme-job"], ...(permanently ? { permanently } : {}) } });
const on = (id: string, ...rest: unknown[]) => ({ args: () => [id, ...rest] });
const many = (id: string) => ({ args: () => [[id]] });
const create = (fields: object) => ({ args: () => [{ name: "Probe", ...fields }] });

export const jobs: Inputs = {
    "POST /api/executions/[id]/cancel": {
        backup: { params: { id: "acme-pending" } },
        restore: { params: { id: "acme-pending-restore" } },
        check: { params: { id: "acme-pending-check" } },
        // A system task runs in the home tenant.
        systemTask: { params: { id: "home-pending-task" }, worksIn: "default" },
        configRestore: { params: { id: "home-pending-config" }, worksIn: "default" },
    },
    "POST /api/jobs": { body: job },
    "PUT /api/jobs/[id]": { body: job },
    "DELETE /api/jobs/[id]": { delete: { query: {} }, permanent: { query: { permanently: "true" } } },
    "POST /api/jobs/bulk": { delete: bulk("delete"), enable: bulk("enable"), permanent: bulk("delete", true) },
    "GET /api/search": { query: { q: "shop" } },
    "templates-bulk.ts bulkDeleteExcludePatternPresets": many("acme-exclude"),
    "templates-bulk.ts bulkDeleteNamingTemplates": many("acme-naming"),
    "templates-bulk.ts bulkDeleteNotificationTemplates": many("acme-template"),
    "templates-bulk.ts bulkDeleteRetentionPolicies": many("acme-retention"),
    "templates-bulk.ts bulkDeleteSchedulePresets": many("acme-schedule"),
    "templates-retention.ts getRetentionPolicyTargets": { args: () => [{ policyId: "acme-retention" }] },
    "templates.ts createExcludePatternPreset": create({ patterns: ["cache/**"] }),
    "templates.ts createNamingTemplate": create({ pattern: "{job_name}_yyyy-MM-dd_HH-mm-ss" }),
    "templates.ts createNotificationTemplate": create({ channels: [{ configId: "acme-mail", events: "FAILED" }] }),
    "templates.ts createRetentionPolicy": create({ config: { mode: "SIMPLE", simple: { keepCount: 7 } } }),
    "templates.ts createSchedulePreset": create({ schedule: "0 4 * * *" }),
    "templates.ts deleteExcludePatternPreset": on("acme-exclude"),
    "templates.ts deleteNamingTemplate": on("acme-naming"),
    "templates.ts deleteNotificationTemplate": on("acme-template"),
    "templates.ts deleteRetentionPolicy": on("acme-retention"),
    "templates.ts deleteSchedulePreset": on("acme-schedule"),
    "templates.ts setDefaultNotificationTemplate": on("acme-template"),
    "templates.ts setDefaultRetentionPolicy": on("acme-retention"),
    "templates.ts updateExcludePatternPreset": on("acme-exclude", { name: "Probe" }),
    "templates.ts updateNamingTemplate": on("acme-naming", { name: "Probe" }),
    "templates.ts updateNotificationTemplate": on("acme-template", { name: "Probe" }),
    "templates.ts updateRetentionPolicy": on("acme-retention", { name: "Probe" }),
    "templates.ts updateSchedulePreset": on("acme-schedule", { name: "Probe" }),
};
