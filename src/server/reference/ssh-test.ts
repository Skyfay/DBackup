import { z } from "zod";

import { object, type RouteNotes } from "./describe";

export const sshTestNotes = {
    "POST /adapters/test-ssh": {
        tag: "Connection Testing",
        id: "testSsh",
        title: "Test SSH Connection (MSSQL)",
        text: "Tests SSH connectivity and verifies backup path access for MSSQL file transfer mode.",
        access: "the right to change connections of the kind of `adapterId` (`sources:write` for a database, `destinations:write` for a storage), `sources:write` without one, in a tenant, never All tenants, since the `config` opens SSH to the host it names.",
        body: {
            config: "MSSQL configuration with SSH settings",
            adapterId: "Adapter type identifier. Without one the config counts as one of a database source.",
            configId: "Saved connection whose secrets fill the empty fields",
            sshCredentialId: "Credential profile of the SSH login",
        },
        answers: {
            200: { text: "SSH test result", schema: object({
                success: z.boolean(),
                message: z.string().meta({ example: "Backup path is readable and writable" }),
            }) },
        },
    },
} satisfies RouteNotes;
