import { z } from "zod";

import { object, type RouteNotes } from "./describe";

export const connectionFormsNotes = {
    "POST /adapters/check-snapshot": {
        tag: "Adapters",
        id: "checkAdapterSnapshot",
        title: "Check Snapshot Availability",
        text: `
            Asks a storage server whether it can produce point-in-time snapshots of its path.

            Currently only SMB, via MS-FSRVP. The snapshot option cannot be enabled on an
            adapter until this reports \`supported: true\`, and the same check runs again when
            the adapter is saved.
        `,
        access: "the right to change connections of the kind of the adapter (`destinations:write` for SMB), in a tenant, never All tenants, since the `config` runs as it comes.",
        body: {
            adapterId: { example: "smb" },
            config: "Adapter connection configuration",
            configId: "Saved connection whose secrets fill the empty fields",
        },
        answers: {
            200: { text: "Probe result. Also returned when the server is unreachable - an unavailable snapshot service is an answer, not an error.", schema: object({
                supported: z.boolean(),
                message: z.string().meta({ example: "\\\\fileserver\\data supports shadow copies (FSRVP 1-1)." }),
            }) },
        },
    },

    "POST /adapters/test-connection": {
        tag: "Connection Testing",
        id: "testConnection",
        title: "Test Connection",
        text: `
            Tests connectivity for the configuration of a connection form. The config runs as it comes, so the
            request needs the right to change connections of the kind of the adapter: \`sources:write\` for a
            database, \`destinations:write\` for a storage adapter, \`notifications:write\` for a channel. It runs in
            the tenant of the caller, All tenants tests nothing.

            With \`configId\` the saved secrets of that connection fill the empty fields, and a successful test keeps
            the version it found in the metadata of the connection.
        `,
        body: {
            adapterId: { description: "Adapter type identifier", example: "mysql" },
            config: "Adapter-specific connection configuration",
            configId: "Existing adapter ID (updates metadata on success)",
            primaryCredentialId: "Credential profile ID to overlay on the primary connection config (username, password, access key, token, etc.)",
            sshCredentialId: "Credential profile ID to overlay on the SSH tunnel config (SSH key or password)",
            storageRole: { description: "Storage adapters only. A directory source is read and never written to.", enum: ["DESTINATION", "SOURCE"], type: "string" },
        },
        answers: {
            200: { text: "Connection result", schema: object({
                success: z.boolean(),
                message: z.string().meta({ example: "Connection successful" }),
                version: z.string().optional().meta({ example: "8.0.35" }),
                hostKey: object({ type: z.string(), key: z.string(), fingerprint: z.string() }).optional().describe("The host key of the SSH server, when the test logged in to one that has no pin with the connection yet. A new connection sends it with its save, which pins it."),
                hostKeyMismatch: object({ expected: z.string(), presented: z.string().nullable() }).optional().describe("Set when the server presented another host key than the pinned one, so the form can offer to trust it."),
            }) },
            403: "The caller may not change connections of this kind, works in All tenants, or may not use a saved login the request names",
        },
    },

    "POST /adapters/access-check": {
        tag: "Connection Testing",
        id: "accessCheck",
        title: "Access Check (List Databases)",
        text: `
            Tests the connection of a database form and discovers the databases it reaches. The config runs as
            it comes, so the request needs \`sources:write\`, the right to change database connections. It runs in
            the tenant of the caller, All tenants checks nothing.
        `,
        body: {
            adapterId: { example: "postgres" },
            configId: "Saved connection whose secrets fill the empty fields",
            primaryCredentialId: "Credential profile of the connection",
            sshCredentialId: "Credential profile of the SSH login",
        },
        answers: {
            200: { text: "Databases found", schema: object({
                success: z.boolean(),
                databases: z.array(z.string()).optional().meta({ example: ["mydb", "app_production"] }),
                message: z.string().optional(),
            }) },
            403: "The caller may not change connections of this kind, works in All tenants, or may not use a saved login the request names",
        },
    },
} satisfies RouteNotes;
