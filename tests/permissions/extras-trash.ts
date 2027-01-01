import type { PrismaClient } from "@prisma/client";
import { PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import type { TrashKind } from "@/services/trash/trash-types";

/** The kinds of records in Recently deleted, by the name of their case, each with the right it was deleted with. */
export const TRASH: Record<string, { kind: TrashKind; permission: Permission }> = {
    job: { kind: "job", permission: PERMISSIONS.JOBS.WRITE },
    key: { kind: "encryptionKey", permission: PERMISSIONS.VAULT.WRITE },
    credential: { kind: "credential", permission: PERMISSIONS.CREDENTIALS.DELETE },
    connection: { kind: "connection", permission: PERMISSIONS.SOURCES.WRITE },
    account: { kind: "user", permission: PERMISSIONS.USERS.WRITE },
};

/** One deleted record of each kind in Acme, `acme-trash-job`, and one each of the two who call, which they just deleted. */
export async function seedTrash(base: PrismaClient): Promise<void> {
    const key = (id: string) => ({ where: { id } });
    const records: Record<string, [record: object, more: object]> = {
        job: [await base.job.findUniqueOrThrow(key("acme-job")), { destinations: [], sources: [], templates: [], channelIds: [], executionIds: [] }],
        key: [await base.encryptionProfile.findUniqueOrThrow(key("free-key")), {}],
        credential: [await base.credentialProfile.findUniqueOrThrow(key("ssh-login")), {}],
        connection: [await base.adapterConfig.findUniqueOrThrow(key("free-source")), {}],
        account: [await base.user.findUniqueOrThrow(key("member")), { memberships: [{ tenantId: "acme", groupId: "free-group" }], accounts: [], twoFactor: null, passkeys: [], apiKeys: [], preferences: [] }],
    };
    for (const [name, { kind, permission }] of Object.entries(TRASH)) {
        const [record, more] = records[name];
        for (const owner of ["acme", "probe", "root"]) {
            const id = `${owner}-gone-${name}`;
            const gone = { ...record, id, name: id, ...(kind === "user" ? { email: `${id}@acme.example` } : {}) };
            await base.deletedRecord.create({
                data: { tenantId: "acme", id: `${owner}-trash-${name}`, kind, recordId: id, name: id, data: JSON.stringify({ record: gone, ...more }), permission, deletedById: owner === "acme" ? null : owner },
            });
        }
    }
}
