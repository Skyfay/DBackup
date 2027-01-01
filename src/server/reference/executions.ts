import { found, type RouteNotes } from "./describe";
import { SuccessResponse } from "./schemas/common";
import { ExecutionDetail } from "./schemas/executions";

export const executionsNotes = {
    "GET /executions/:id": {
        tag: "Executions",
        id: "getExecution",
        title: "Get Execution",
        text: `
            Poll the status of a running or completed execution.
            Use \`includeLogs=true\` to include full execution log entries.
        `,
        query: {
            includeLogs: { description: "Include full execution log entries", default: false },
        },
        answers: {
            200: { text: "Execution details", schema: found(ExecutionDetail) },
            404: true,
        },
    },

    "POST /executions/:id/cancel": {
        tag: "Executions",
        id: "cancelExecution",
        title: "Cancel Execution",
        text: `
            Cancel a pending or running execution.

            - A \`Pending\` execution is cancelled immediately.
            - A \`Running\` execution receives an abort signal. If the process is not
              running in this server instance the status is forced to \`Cancelled\` in
              the database.

            | Type | Permission |
            | :--- | :--- |
            | \`Backup\` | \`jobs:execute\` |
            | \`Restore\` | \`storage:restore\` |
            | \`IntegrityCheck\` | \`settings:write\` |
            | \`Verification\` | \`storage:read\` |
            | \`System Restore\` | a platform admin with a session, never an API key |

            A caller without any of these permissions gets \`403\` before the execution is read.
        `,
        access: "the one that starts an execution of its type: `jobs:execute` for a backup, `storage:restore` for a restore, `settings:write` for an integrity check and `storage:read` for a verification. The restore of a configuration is cancelled only by a platform admin signed in with a session.",
        answers: {
            200: { text: "Execution cancelled", schema: SuccessResponse },
            400: "Execution is already completed and cannot be cancelled",
            404: true,
        },
    },
} satisfies RouteNotes;
