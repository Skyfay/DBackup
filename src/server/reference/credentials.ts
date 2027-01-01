import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { BulkResponse, ErrorAnswer, FieldErrors, SuccessResponse } from "./schemas/common";
import { CredentialData, CredentialProfile, CredentialType } from "./schemas/credentials";

export const credentialsNotes = {
    "GET /credentials": {
        tag: "Vault",
        id: "listCredentialProfiles",
        title: "List Credential Profiles",
        text: `
            Returns all credential profiles. Secrets are never included in the
            response - use \`GET /credentials/{id}/reveal\` for that. Filter by
            \`type\` to scope results (e.g. only \`USERNAME_PASSWORD\` profiles).
        `,
        query: {
            type: `
                Discriminator for the secret payload shape. The matching adapters are:
                - \`USERNAME_PASSWORD\`: MySQL, MariaDB, Postgres, MongoDB, MSSQL, Redis, FTP, SMB, WebDAV
                - \`SSH_KEY\`: SFTP, Rsync, and the SSH tunnel slot of any DB adapter
                - \`ACCESS_KEY\`: S3 (AWS, generic, R2, Hetzner)
                - \`TOKEN\`: Gotify, ntfy, Pushover, Telegram
                - \`SMTP\`: Email
                - \`WEBHOOK\`: Discord, Slack, Teams, generic webhook
                - \`OAUTH\`: Google Drive, Dropbox, OneDrive
            `,
            includeCounts: `
                Adds \`usageCount\` and \`usedBy\` to every profile: how many connections use it, and
                the adapter IDs of those connections.
            `,
        },
        answers: {
            200: { text: "Sanitized credential profile list", schema: found(z.array(CredentialProfile)) },
        },
    },

    "POST /credentials": {
        tag: "Vault",
        id: "createCredentialProfile",
        title: "Create Credential Profile",
        text: `
            Create a new credential profile. The \`data\` payload is validated
            against the per-type Zod schema and stored AES-256-GCM encrypted.
        `,
        body: {
            type: `
                Discriminator for the secret payload shape. The matching adapters are:
                - \`USERNAME_PASSWORD\`: MySQL, MariaDB, Postgres, MongoDB, MSSQL, Redis, FTP, SMB, WebDAV
                - \`SSH_KEY\`: SFTP, Rsync, and the SSH tunnel slot of any DB adapter
                - \`ACCESS_KEY\`: S3 (AWS, generic, R2, Hetzner)
                - \`TOKEN\`: Gotify, ntfy, Pushover, Telegram
                - \`SMTP\`: Email
                - \`WEBHOOK\`: Discord, Slack, Teams, generic webhook
                - \`OAUTH\`: Google Drive, Dropbox, OneDrive
            `,
            data: CredentialData.describe("Type-specific secret payload. Shape MUST match `type`."),
        },
        answers: {
            201: { text: "Created", schema: found(CredentialProfile) },
            400: { text: "The body or the secret is not valid", schema: ErrorAnswer.extend({ details: FieldErrors.optional() }) },
        },
    },

    "POST /credentials/bulk": {
        tag: "Vault",
        id: "bulkDeleteCredentialProfiles",
        title: "Bulk Delete Credential Profiles",
        text: `
            Deletes several credential profiles in a single request.

            A profile still attached to an adapter is kept and reported in \`data.failed\` with
            its reference count.
        `,
        body: {
            action: { enum: ["delete"] },
            permanently: "Skips Recently deleted. Needs `tenant-settings:write`.",
        },
        answers: {
            200: { text: "Deletion applied, with per-profile outcomes", schema: BulkResponse },
            400: "Invalid request body",
        },
    },

    "GET /credentials/:id": {
        tag: "Vault",
        id: "getCredentialProfile",
        title: "Get Credential Profile",
        text: "Returns the sanitized profile (no secret payload).",
        answers: {
            200: { text: "Profile", schema: found(CredentialProfile) },
            404: true,
        },
    },

    "PUT /credentials/:id": {
        tag: "Vault",
        id: "updateCredentialProfile",
        title: "Update Credential Profile",
        text: `
            Update name, description, and/or rotate the secret payload. Send only
            the fields you want to change. The \`type\` is immutable after creation.
        `,
        body: {
            data: CredentialData.describe("Type-specific payload (see CredentialProfileInput.data)"),
        },
        answers: {
            200: { text: "Updated", schema: found(CredentialProfile) },
            404: true,
        },
    },

    "DELETE /credentials/:id": {
        tag: "Vault",
        id: "deleteCredentialProfile",
        title: "Delete Credential Profile",
        text: `
            Deletes the profile if no adapter still references it. Returns
            \`409 Conflict\` with the reference count if the profile is in use.
        `,
        query: { permanently: { description: "`true` skips Recently deleted. Needs `tenant-settings:write`.", enum: ["true", "false"], default: "false" } },
        answers: {
            200: { text: "Deleted", schema: SuccessResponse },
            404: true,
            409: { text: "Profile is still referenced by one or more adapters", schema: object({ error: z.string(), references: z.int() }) },
        },
    },

    "GET /credentials/:id/usage": {
        tag: "Vault",
        id: "getCredentialProfileUsage",
        title: "Get Credential Profile Usage",
        text: "Returns the list of adapter configs that reference this profile.",
        answers: {
            200: { text: "Reference list", schema: found(object({
                count: z.int(),
                references: z.array(object({ adapterId: z.string(), name: z.string(), type: z.string(), slot: z.enum(["primary", "ssh"]) })),
            })) },
            404: true,
        },
    },

    "GET /credentials/:id/reveal": {
        tag: "Vault",
        id: "revealCredentialProfile",
        title: "Reveal Credential Profile Secrets",
        text: `
            Returns the decrypted credential payload. Each call is
            recorded in the audit log.
        `,
        answers: {
            200: { text: "Decrypted payload", schema: found(object({
                id: z.string(),
                name: z.string(),
                type: CredentialType,
                payload: CredentialData.describe("The secret, its fields depend on `type`"),
            })) },
            404: true,
        },
    },
} satisfies RouteNotes;
