import { z } from "zod";

import { ADAPTER_DEFINITIONS } from "@/lib/adapters/definitions";
import { type RouteNotes } from "./describe";
import { BulkResponse, SuccessResponse } from "./schemas/common";
import { AdapterConfig } from "./schemas/connections";

/** The adapters of a kind, as a list. */
const adapterIds = (type: string) => ADAPTER_DEFINITIONS.filter((one) => one.type === type).map(({ id }) => `\`${id}\``).join(", ");

export const connectionsNotes = {
    "GET /adapters": {
        tag: "Adapters",
        id: "listAdapters",
        title: "List Adapters",
        text: `
            List all adapter configurations of a given type. Secret fields are left out of the response.

            After the own connections come the destinations and notification channels other tenants share
            with the tenant of the caller, each with \`provided\`. Their \`config\` is empty, the address, login
            and settings stay with the tenant that shares them. A caller with \`platform-sharing:read\` also
            gets \`share\` on each own connection the tenant shares with other tenants.

            With \`type=database\` and \`shared=true\` the list ends with the servers of other tenants whose
            databases the tenant of the caller holds now, one row per server with \`sharedServer\`. Such a
            row has an empty \`config\` and names nothing of the server but its name, its engine and its
            version. A session in All tenants gets none of them.

            **Permission depends on type:**
            - \`database\` → \`sources:view\`
            - \`storage\` → \`destinations:read\`
            - \`notification\` → \`notifications:read\`
        `,
        query: {
            type: "Adapter category",
            role: { description: "Narrows storage adapters to one role (case-insensitive). Omit to receive both. Ignored for other adapter types.", enum: ["DESTINATION", "SOURCE"] },
            shared: { description: "With `type=database`, also lists the servers of other tenants whose databases the tenant of the caller holds now. Ignored for other adapter types.", enum: ["true"] },
            overview: { description: "Adds the usage, the last backup and the health of each connection", default: false },
        },
        answers: {
            200: { text: "Adapter list", schema: z.array(AdapterConfig) },
            400: "The type is missing or not database, storage or notification",
            403: true,
        },
    },

    "POST /adapters": {
        tag: "Adapters",
        id: "createAdapter",
        title: "Create Adapter",
        text: `
            Create a new adapter configuration. Sensitive config fields (passwords, keys) are automatically encrypted before storage.

            **Permission depends on type:**
            - \`database\` → \`sources:write\`
            - \`storage\` → \`destinations:write\`
            - \`notification\` → \`notifications:write\`
        `,
        required: ["name", "type", "adapterId", "config"],
        body: {
            name: { example: "Production MySQL" },
            type: { enum: ["database", "storage", "notification"] },
            adapterId: `
                Adapter type identifier. Available values:

                **Database:** ${adapterIds("database")}

                **Storage:** ${adapterIds("storage")}

                **Notification:** ${adapterIds("notification")}
            `,
            config: "Adapter-specific configuration. See adapter documentation for fields.",
            // The form stores what it found out itself, and hands over the key it tested.
            metadata: false,
            sshHostKey: false,
            primaryCredentialId: "Credential profile with the login of the connection",
            sshCredentialId: "Credential profile with the SSH login",
            storageRole: { description: "Storage adapters only - see AdapterConfig.storageRole. Ignored for other types.", default: "DESTINATION", enum: ["DESTINATION", "SOURCE"] },
        },
        answers: {
            201: { text: "Adapter created", schema: AdapterConfig },
            400: "The type is not database, storage or notification, the adapter is not one of that type, a required field is missing or invalid, or the platform lets the tenant add no connection of this kind itself",
            403: true,
            409: "Adapter with this name and type already exists",
        },
    },

    "POST /adapters/bulk": {
        tag: "Adapters",
        id: "bulkDeleteAdapters",
        title: "Bulk Delete Adapters or Switch Their Settings",
        text: `
            Deletes several adapter configurations in a single request, or switches one setting
            of the Behavior part on all of them.

            Permissions are checked per distinct adapter type in the selection, so a mixed
            batch requires every matching write permission (\`sources:write\`,
            \`destinations:write\`, \`notifications:write\`).

            An adapter still referenced by a job, a directory source or a notification template
            is kept and reported in \`data.failed\` with the names holding it. The request itself
            still answers \`200\`.

            | Action | What it switches | Applies to |
            | :--- | :--- | :--- |
            | \`disable-health-alerts\`, \`enable-health-alerts\` | The offline and back notifications | Databases, directory sources and destinations |
            | \`exclude-from-restore\`, \`include-in-restore\` | Whether it is a restore target | Databases |
            | \`disable-integrity-checks\`, \`enable-integrity-checks\` | Whether the scheduled integrity check includes it | Destinations |
            | \`mark-air-gapped\`, \`unmark-air-gapped\` | Whether it is connected only now and then | Destinations |

            An adapter a setting does not apply to is reported in \`data.failed\` with the reason.
        `,
        body: {
            permanently: "A delete skips Recently deleted. Needs `tenant-settings:write`.",
        },
        answers: {
            200: { text: "Deletion or change applied, with per-adapter outcomes", schema: BulkResponse },
            400: "Invalid request body",
            403: true,
            404: "None of the given ids exist",
        },
    },

    "PUT /adapters/:id": {
        tag: "Adapters",
        id: "updateAdapter",
        title: "Update Adapter",
        body: {
            config: "Updated configuration (merged with existing)",
            // The form stores what it found out itself, and hands over the key it tested.
            metadata: false,
            sshHostKey: false,
            primaryCredentialId: "Credential profile with the login of the connection",
            sshCredentialId: "Credential profile with the SSH login",
            storageRole: { description: "Storage adapters only. Rejected with 400 while a job still uses the adapter in its current role, since the change would remove it from that job's picker.", enum: ["DESTINATION", "SOURCE"] },
        },
        answers: {
            200: { text: "Adapter updated", schema: AdapterConfig },
            403: true,
            404: true,
            409: "Another adapter with this name and type already exists",
        },
    },

    "DELETE /adapters/:id": {
        tag: "Adapters",
        id: "deleteAdapter",
        title: "Delete Adapter",
        text: "Deletes an adapter configuration. Returns error 400 if the adapter is still referenced by active jobs, or while its tenant shares it with other tenants.",
        query: { permanently: { description: "`true` skips Recently deleted. Needs `tenant-settings:write`.", enum: ["true", "false"], default: "false" } },
        answers: {
            200: { text: "Adapter deleted", schema: SuccessResponse },
            400: "Adapter is still in use by jobs, or shared with other tenants",
            403: true,
            404: true,
        },
    },

    "POST /adapters/:id/clone": {
        tag: "Adapters",
        id: "cloneAdapter",
        title: "Clone Adapter",
        text: `
            Creates a copy of the adapter configuration with the suffix \`(Copy)\` appended to
            the name. The same write permission as the adapter type is required:
            - \`database\` - \`sources:write\`
            - \`storage\` - \`destinations:write\`
            - \`notification\` - \`notifications:write\`
        `,
        body: {
            name: "Name of the copy, the name of the original with `(Copy)` without one",
            role: { description: "Storage adapters only. The copy keeps the role of the original without one.", enum: ["DESTINATION", "SOURCE"], type: "string" },
        },
        answers: {
            201: { text: "Cloned adapter", schema: AdapterConfig },
            400: "The role does not fit the adapter, or the platform lets the tenant add no connection of this kind itself",
            403: true,
            404: true,
        },
    },
} satisfies RouteNotes;
