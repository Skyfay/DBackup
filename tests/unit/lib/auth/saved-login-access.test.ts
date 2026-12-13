// @vitest-environment node
/**
 * A saved login is matched to a form by its type alone, and database sources share theirs with FTP,
 * SMB and WebDAV, as sources and destinations share SSH logins. So a saved login only goes to a new
 * address through someone who may change every connection that signs in with it, in both
 * directions, or who may reveal it anyway.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionError } from "@/lib/logging/errors";

const db = vi.hoisted(() => ({ findMany: vi.fn(), findUnique: vi.fn() }));

vi.mock("@/lib/logging/logger", () => ({
    logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));
vi.mock("@/lib/prisma", () => ({
    default: {
        adapterConfig: {
            findMany: (...args: unknown[]) => db.findMany(...args),
            findUnique: (...args: unknown[]) => db.findUnique(...args),
        },
    },
}));
vi.mock("@/lib/auth/access-control", () => ({
    hasPermissionWithContext: (ctx: { isPlatformAdmin: boolean; allTenants: boolean; permissions: string[] }, permission: string) =>
        (ctx.isPlatformAdmin && !ctx.allTenants) || ctx.permissions.includes(permission),
    tenantOf: (ctx: { tenantId: string | null }) => {
        if (!ctx.tenantId) throw new PermissionError("tenant");
        return ctx.tenantId;
    },
}));
// The stored config is kept as plain JSON in these rows.
vi.mock("@/lib/crypto", () => ({ decryptConfig: (config: unknown) => config }));

const { assertMayApplySavedLogin, assertMayUseSavedLogins } = await import("@/lib/auth/saved-login-access");

const caller = (...permissions: string[]) => ({ tenantId: "acme", isPlatformAdmin: false, allTenants: false, permissions });
const DEST_ONLY = caller("destinations:read", "destinations:write", "credentials:read");
const SOURCES_ONLY = caller("sources:view", "sources:read", "sources:write", "credentials:read");
const BACKUP_ADMIN = caller("sources:view", "sources:write", "destinations:read", "destinations:write", "notifications:read", "notifications:write", "credentials:read");

/** The connections of the tenant by the saved logins they sign in with. */
const CONNECTIONS = [
    { id: "pg", adapterId: "postgres", primaryCredentialId: "pg-login", sshCredentialId: "jump-key", config: { host: "db.internal", port: 5432 } },
    { id: "nas", adapterId: "sftp", primaryCredentialId: "nas-key", sshCredentialId: null, config: { host: "nas.internal", port: 22 } },
    { id: "ftp", adapterId: "ftp", primaryCredentialId: "ftp-login", sshCredentialId: null, config: { host: "ftp.internal", port: 21 } },
    // A destination the admin gave the login of the database on purpose.
    { id: "ftp-shared", adapterId: "ftp", primaryCredentialId: "pg-login", sshCredentialId: null, config: { host: "ftp.internal", port: 21 } },
];

beforeEach(() => {
    vi.clearAllMocks();
    db.findMany.mockImplementation(async ({ where }: { where: { OR: { primaryCredentialId?: { in: string[] }; sshCredentialId?: { in: string[] } }[] } }) => {
        const primary = where.OR[0].primaryCredentialId?.in ?? [];
        const ssh = where.OR[1].sshCredentialId?.in ?? [];
        return CONNECTIONS
            .filter((row) => primary.includes(row.primaryCredentialId ?? "") || ssh.includes(row.sshCredentialId ?? ""))
            .map((row) => ({ adapterId: row.adapterId }));
    });
    db.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
        const row = CONNECTIONS.find((candidate) => candidate.id === where.id);
        return row ? { ...row, config: JSON.stringify(row.config) } : null;
    });
});

describe("a saved login of a database on a form of a destination", () => {
    it("is refused to someone who only changes destinations, at a host of their own", async () => {
        const applied = assertMayApplySavedLogin(DEST_ONLY, { adapterId: "ftp", config: { host: "evil.example", port: 2121 } }, ["pg-login"]);
        await expect(applied).rejects.toBeInstanceOf(PermissionError);
        await expect(applied).rejects.toThrow(/sources:write or credentials:reveal/);
    });

    it("is refused on a save of a new destination as well", async () => {
        await expect(assertMayUseSavedLogins(DEST_ONLY, ["pg-login", null])).rejects.toBeInstanceOf(PermissionError);
    });

    it("is refused when the form names the destination that holds it but points at another host", async () => {
        const applied = assertMayApplySavedLogin(DEST_ONLY, { adapterId: "ftp", configId: "ftp-shared", config: { host: "evil.example", port: 21 } }, ["pg-login"]);
        await expect(applied).rejects.toBeInstanceOf(PermissionError);
    });

    it("is refused when the form names a saved connection of another kind that holds it", async () => {
        const applied = assertMayApplySavedLogin(DEST_ONLY, { adapterId: "ftp", configId: "pg", config: { host: "db.internal", port: 5432 } }, ["pg-login"]);
        await expect(applied).rejects.toBeInstanceOf(PermissionError);
    });

    it("passes on the form of the destination that holds it while it keeps its address", async () => {
        await expect(assertMayApplySavedLogin(DEST_ONLY, { adapterId: "ftp", configId: "ftp-shared", config: { host: "ftp.internal", port: 21 } }, ["pg-login"])).resolves.toBeUndefined();
    });

    it("passes on an edit of that destination that keeps its config, and is refused on one that moves it", async () => {
        await expect(assertMayUseSavedLogins(DEST_ONLY, ["pg-login"], { configId: "ftp-shared" })).resolves.toBeUndefined();
        await expect(assertMayUseSavedLogins(DEST_ONLY, ["pg-login"], { configId: "ftp-shared", config: { host: "evil.example" } })).rejects.toBeInstanceOf(PermissionError);
        // The config may come as JSON text, the way it is stored.
        await expect(assertMayUseSavedLogins(DEST_ONLY, ["pg-login"], { configId: "ftp-shared", config: JSON.stringify({ host: "ftp.internal", port: 21 }) })).resolves.toBeUndefined();
    });
});

describe("a saved login of a destination on a form of a source", () => {
    it("is refused to someone who only changes sources, through the SSH test of a database", async () => {
        const applied = assertMayApplySavedLogin(SOURCES_ONLY, { adapterId: "postgres", config: { sshHost: "evil.example" } }, ["nas-key"]);
        await expect(applied).rejects.toThrow(/destinations:write or credentials:reveal/);
    });

    it("is refused on a save of a new source as well", async () => {
        await expect(assertMayUseSavedLogins(SOURCES_ONLY, [null, "nas-key"])).rejects.toBeInstanceOf(PermissionError);
    });
});

describe("who may still apply a saved login", () => {
    it("someone who may change every kind of connection that signs in with it", async () => {
        await expect(assertMayApplySavedLogin(BACKUP_ADMIN, { adapterId: "ftp", config: { host: "elsewhere.example" } }, ["pg-login", "jump-key"])).resolves.toBeUndefined();
    });

    it("someone who may reveal the saved logins anyway, without asking the database", async () => {
        await expect(assertMayApplySavedLogin(caller("destinations:write", "credentials:reveal"), { adapterId: "ftp", config: { host: "evil.example" } }, ["pg-login"])).resolves.toBeUndefined();
        expect(db.findMany).not.toHaveBeenCalled();
    });

    it("a platform admin", async () => {
        await expect(assertMayApplySavedLogin({ ...caller(), isPlatformAdmin: true }, { adapterId: "ftp", config: {} }, ["pg-login"])).resolves.toBeUndefined();
    });

    it("someone of the same kind, for a login only that kind uses", async () => {
        await expect(assertMayApplySavedLogin(DEST_ONLY, { adapterId: "ftp", config: { host: "other.example" } }, ["ftp-login"])).resolves.toBeUndefined();
        await expect(assertMayApplySavedLogin(SOURCES_ONLY, { adapterId: "postgres", config: { host: "other.example" } }, ["jump-key"])).resolves.toBeUndefined();
    });

    it("whoever may change the kind, for a login no connection uses yet", async () => {
        await expect(assertMayApplySavedLogin(DEST_ONLY, { adapterId: "ftp", config: { host: "other.example" } }, ["fresh-login"])).resolves.toBeUndefined();
    });
});

describe("the gate of the kind itself", () => {
    it("still refuses a form of a kind the caller may not change", async () => {
        await expect(assertMayApplySavedLogin(DEST_ONLY, { adapterId: "postgres", config: {} }, ["ftp-login"])).rejects.toThrow(/sources:write or credentials:reveal/);
    });

    it("still refuses All tenants", async () => {
        await expect(assertMayApplySavedLogin({ ...BACKUP_ADMIN, tenantId: null as unknown as string, allTenants: true }, { adapterId: "ftp", config: {} }, ["ftp-login"])).rejects.toBeInstanceOf(PermissionError);
    });
});
