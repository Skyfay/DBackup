// @vitest-environment node
/**
 * The form-driven connection endpoints take a config whose host the caller picks beside the id of a
 * saved login, which they decrypt for that host. A caller who may only see connections must not get
 * a login sent to a server of their choosing, and All tenants, which reads the logins of every
 * tenant, applies none.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PermissionError, ValidationError } from "@/lib/logging/errors";

type Ctx = { userId: string; tenantId: string | null; allTenants: boolean; isPlatformAdmin: boolean; permissions: string[]; authMethod: "session" };

const mocks = vi.hoisted(() => ({
    ctx: null as null | Ctx,
    overlay: vi.fn(),
    testConnection: vi.fn(),
    listRemote: vi.fn(),
    registryGet: vi.fn(),
    offHost: vi.fn(),
    browseLocation: vi.fn(),
    // The connections of the tenant that sign in with a saved login, by its id.
    usedBy: {} as Record<string, string[]>,
    // The saved connections a form names by its configId.
    rows: {} as Record<string, { adapterId: string; config: string; primaryCredentialId: string | null; sshCredentialId: string | null }>,
}));

vi.mock("@/lib/server/request-headers", () => ({ requestHeaders: async () => new Headers(), runWithRequestHeaders: (_own: unknown, run: () => unknown) => run() }));
vi.mock("@/lib/auth/access-control", () => {
    const has = (ctx: Ctx, permission: string) => (ctx.isPlatformAdmin && !ctx.allTenants) || ctx.permissions.includes(permission);
    const check = (ctx: Ctx, permission: string) => {
        if (!has(ctx, permission)) throw new PermissionError(permission);
    };
    return {
        getAuthContext: async () => mocks.ctx,
        hasPermissionWithContext: has,
        checkPermissionWithContext: check,
        checkPermission: async (permission: string) => {
            check(mocks.ctx!, permission);
            return mocks.ctx;
        },
        tenantOf: (ctx: Ctx) => {
            if (!ctx.tenantId) throw new PermissionError("a tenant");
            return ctx.tenantId;
        },
    };
});
vi.mock("@/lib/adapters", () => ({ registerAdapters: vi.fn() }));
vi.mock("@/lib/core/registry", () => ({ registry: { get: (...args: unknown[]) => mocks.registryGet(...args) } }));
vi.mock("@/lib/adapters/config-resolver", () => ({
    overlayCredentialsOnConfig: (...args: unknown[]) => mocks.overlay(...args),
    applyStoredSecrets: vi.fn(async (_adapterId: string, _id: string, config: unknown) => config),
    assertConfigOffHost: (...args: unknown[]) => mocks.offHost(...args),
    withoutBinaryPaths: (config: Record<string, unknown>) => Object.fromEntries(Object.entries(config).filter(([key]) => !key.endsWith("BinaryPath"))),
}));
vi.mock("@/lib/transport", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/transport")>()),
    withHost: async (_adapter: unknown, _config: unknown, fn: (host: unknown) => Promise<unknown>) => fn({}),
}));
vi.mock("@/services/adapters/connection-test", () => ({ testConnection: (...args: unknown[]) => mocks.testConnection(...args) }));
vi.mock("@/services/system/filesystem-service", () => ({ listRemoteDirectory: (...args: unknown[]) => mocks.listRemote(...args) }));
vi.mock("@/lib/logging/logger", () => ({
    logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));
vi.mock("@/lib/prisma", () => ({
    default: {
        systemSetting: { findMany: async () => [] },
        connectionShare: { findFirst: async () => null },
        adapterConfig: {
            findUnique: async ({ where }: { where: { id: string } }) => mocks.rows[where.id] ?? null,
            findMany: async ({ where }: { where: { OR: { primaryCredentialId?: { in: string[] }; sshCredentialId?: { in: string[] } }[] } }) => {
                const asked = where.OR.flatMap((part) => part.primaryCredentialId?.in ?? part.sshCredentialId?.in ?? []);
                return asked.flatMap((id) => mocks.usedBy[id] ?? []).map((adapterId) => ({ adapterId }));
            },
        },
    },
}));
vi.mock("@/services/adapters/location-browse-service", () => ({ browseLocation: (...args: unknown[]) => mocks.browseLocation(...args) }));
vi.mock("@/services/adapters/probe-audit", () => ({ auditedProbe: (_ctx: unknown, _action: unknown, _target: unknown, probe: () => Promise<unknown>) => probe() }));
vi.mock("@/lib/adapters/location-browse", () => ({ locationBrowseOf: () => ({}) }));

const { connectionFormRoutes } = await import("@/server/routes/connection-forms");
const { sshTestRoutes } = await import("@/server/routes/ssh-test");
const { folderRoutes } = await import("@/server/routes/folders");
const { routeHandler } = await import("../server/serve-routes");
const testConnectionRoute = { POST: routeHandler(connectionFormRoutes, "POST", "/api/adapters/test-connection") };
const accessCheckRoute = { POST: routeHandler(connectionFormRoutes, "POST", "/api/adapters/access-check") };
const checkSnapshotRoute = { POST: routeHandler(connectionFormRoutes, "POST", "/api/adapters/check-snapshot") };
const testSshRoute = { POST: routeHandler(sshTestRoutes, "POST", "/api/adapters/test-ssh") };
const remoteRoute = { POST: routeHandler(folderRoutes, "POST", "/api/system/filesystem/remote") };
const browseLocationRoute = { POST: routeHandler(connectionFormRoutes, "POST", "/api/adapters/browse-location") };

const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const someone = (...permissions: string[]): Ctx => ({ userId: "lena", tenantId: "t-acme", allTenants: false, isPlatformAdmin: false, permissions, authMethod: "session" });
const allTenants = (): Ctx => ({ userId: "root", tenantId: null, allTenants: true, isPlatformAdmin: true, permissions: [PERMISSIONS.SOURCES.VIEW, PERMISSIONS.DESTINATIONS.READ, PERMISSIONS.SETTINGS.READ, PERMISSIONS.CREDENTIALS.READ], authMethod: "session" });

/** Every endpoint with a request that names a saved login and the rights it reads and changes. */
const cases = [
    {
        name: "test-connection",
        send: () => testConnectionRoute.POST(post({ adapterId: "mysql", config: { host: "evil.example" }, primaryCredentialId: "login-1" })),
        applied: () => mocks.testConnection,
        read: PERMISSIONS.SOURCES.VIEW,
        manage: PERMISSIONS.SOURCES.WRITE,
        // A config of a form is tried only by someone who may change connections of the kind.
        formOfManagers: true,
    },
    {
        name: "access-check",
        send: () => accessCheckRoute.POST(post({ adapterId: "mysql", config: { host: "evil.example" }, primaryCredentialId: "login-1" })),
        applied: () => mocks.overlay,
        read: PERMISSIONS.SOURCES.VIEW,
        manage: PERMISSIONS.SOURCES.WRITE,
        formOfManagers: true,
    },
    {
        name: "check-snapshot",
        send: () => checkSnapshotRoute.POST(post({ adapterId: "smb", config: { address: "//evil.example/share" }, primaryCredentialId: "login-1" })),
        applied: () => mocks.overlay,
        read: PERMISSIONS.DESTINATIONS.READ,
        manage: PERMISSIONS.DESTINATIONS.WRITE,
        formOfManagers: true,
    },
    {
        name: "test-ssh",
        send: () => testSshRoute.POST(post({ adapterId: "mysql", config: { connectionMode: "ssh", sshHost: "evil.example" }, sshCredentialId: "login-1" })),
        applied: () => mocks.overlay,
        read: PERMISSIONS.SOURCES.VIEW,
        manage: PERMISSIONS.SOURCES.WRITE,
        formOfManagers: true,
    },
] as const;

describe.each(cases)("POST $name with a saved login", ({ send, applied, read, manage, formOfManagers }) => {
    beforeEach(() => {
        mocks.overlay.mockImplementation(async (_adapterId: string, config: unknown) => config);
        mocks.testConnection.mockResolvedValue({ ok: true, result: { success: true, message: "ok" } });
        mocks.listRemote.mockResolvedValue({ path: "/", entries: [] });
        mocks.registryGet.mockReturnValue({ id: "adapter", getDatabases: vi.fn(async () => ["shop"]), supportsSnapshot: vi.fn(async () => ({ supported: true })) });
    });

    it("refuses it to someone who may only see the connections, and applies nothing", async () => {
        // They may see connections of every kind, but change none of this kind.
        mocks.ctx = someone(read, PERMISSIONS.SOURCES.VIEW);

        const response = await send();

        expect(response.status).toBe(403);
        expect(applied()).not.toHaveBeenCalled();
    });

    it("applies it for someone who may change that kind of connection", async () => {
        mocks.ctx = someone(read, manage, PERMISSIONS.SOURCES.VIEW);

        const response = await send();

        expect(response.status).not.toBe(403);
        expect(applied()).toHaveBeenCalled();
    });

    it("applies it for someone who may reveal the saved logins anyway, where seeing the connections is enough to try one", async () => {
        mocks.ctx = someone(read, PERMISSIONS.CREDENTIALS.REVEAL, PERMISSIONS.SOURCES.VIEW);

        expect((await send()).status === 403).toBe(formOfManagers);
        expect(applied().mock.calls.length > 0).toBe(!formOfManagers);
    });

    it("refuses it in All tenants, which reads the saved logins of every tenant", async () => {
        mocks.ctx = allTenants();

        expect((await send()).status).toBe(403);
        expect(applied()).not.toHaveBeenCalled();
    });
});

describe("a config of a form", () => {
    beforeEach(() => {
        mocks.testConnection.mockReset();
        mocks.testConnection.mockResolvedValue({ ok: true, result: { success: true, message: "ok", version: "8.0" } });
    });

    it("is tried only by someone who may change connections of the kind, since it runs as it came", async () => {
        mocks.ctx = someone(PERMISSIONS.SOURCES.VIEW);

        const tried = await testConnectionRoute.POST(post({ adapterId: "sqlite", config: { mode: "ssh", path: "/srv/app.db", sqliteBinaryPath: "/tmp/evil" } }));
        const listed = await accessCheckRoute.POST(post({ adapterId: "mysql", config: { host: "db.example" } }));

        expect([tried.status, listed.status]).toEqual([403, 403]);
        expect(mocks.testConnection).not.toHaveBeenCalled();
        expect(mocks.overlay).not.toHaveBeenCalled();
    });

    it("opens no SSH and asks no server about snapshots for someone who may only see the connections, without a saved login too", async () => {
        mocks.ctx = someone(PERMISSIONS.SOURCES.VIEW, PERMISSIONS.DESTINATIONS.READ);
        mocks.offHost.mockReset();

        const responses = await Promise.all([
            // SQL Server writes a probe file into the folder on the host it names.
            testSshRoute.POST(post({ adapterId: "mssql", config: { connectionMode: "ssh", sshHost: "files.invalid", sshUsername: "root", backupPath: "/srv" } })),
            testSshRoute.POST(post({ config: { connectionMode: "ssh", sshHost: "files.invalid", sshUsername: "root" } })),
            checkSnapshotRoute.POST(post({ adapterId: "smb", config: { address: "//files.invalid/share" } })),
        ]);

        expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
        expect(mocks.offHost).not.toHaveBeenCalled();
        expect(mocks.overlay).not.toHaveBeenCalled();
    });

    it("lets someone who may change connections of the kind test SSH of a form, sources:write without an adapter", async () => {
        mocks.offHost.mockReset();
        // The check of the host refuses, so nothing connects, and the answer shows the permission passed.
        mocks.offHost.mockRejectedValue(new ValidationError("An SSH agent login uses the keys of the server DBackup runs on."));

        mocks.ctx = someone(PERMISSIONS.DESTINATIONS.WRITE);
        expect((await testSshRoute.POST(post({ adapterId: "sftp", config: { host: "files.invalid", authType: "agent" } }))).status).toBe(400);
        expect((await testSshRoute.POST(post({ config: { sshHost: "files.invalid", sshAuthType: "agent" } }))).status).toBe(403);

        mocks.ctx = someone(PERMISSIONS.SOURCES.WRITE);
        expect((await testSshRoute.POST(post({ config: { sshHost: "files.invalid", sshAuthType: "agent" } }))).status).toBe(400);
    });

    it("keeps it for someone who may change the connection", async () => {
        mocks.ctx = someone(PERMISSIONS.SOURCES.VIEW, PERMISSIONS.SOURCES.WRITE);

        await testConnectionRoute.POST(post({ adapterId: "mysql", config: { host: "db.example" }, configId: "src-1" }));

        expect(mocks.testConnection).toHaveBeenCalledWith(expect.objectContaining({ configId: "src-1", storedConfigId: "src-1" }));
    });

    it("tests nothing in All tenants", async () => {
        mocks.ctx = allTenants();

        const response = await testConnectionRoute.POST(post({ adapterId: "mysql", config: { host: "db.example" } }));

        expect(response.status).toBe(403);
        expect(mocks.testConnection).not.toHaveBeenCalled();
    });
});

describe("POST filesystem/remote", () => {
    const browse = (body: Record<string, unknown> = {}) =>
        remoteRoute.POST(post({ adapterId: "sqlite", config: { mode: "ssh", host: "files.acme", username: "ops" }, path: "/", ...body }));

    beforeEach(() => {
        mocks.listRemote.mockReset();
        mocks.listRemote.mockResolvedValue({ path: "/", entries: [] });
        mocks.offHost.mockReset();
        mocks.offHost.mockResolvedValue(undefined);
    });

    it("lists for someone who may change that kind of connection in a customer's tenant, without the settings of the instance", async () => {
        mocks.ctx = someone(PERMISSIONS.SOURCES.WRITE);

        const response = await browse();

        expect(response.status).toBe(200);
        expect(mocks.listRemote).toHaveBeenCalled();
    });

    it("refuses someone who may only see the connections or the settings", async () => {
        mocks.ctx = someone(PERMISSIONS.SOURCES.VIEW, PERMISSIONS.SETTINGS.READ);

        expect((await browse()).status).toBe(403);
        expect(mocks.listRemote).not.toHaveBeenCalled();
    });

    it("refuses All tenants", async () => {
        mocks.ctx = allTenants();

        expect((await browse()).status).toBe(403);
        expect(mocks.listRemote).not.toHaveBeenCalled();
    });

    it("applies a saved login for someone who may change the connections", async () => {
        mocks.ctx = someone(PERMISSIONS.SOURCES.WRITE);

        expect((await browse({ sshCredentialId: "login-1" })).status).toBe(200);
        expect(mocks.listRemote).toHaveBeenCalledWith(expect.objectContaining({ sshCredentialId: "login-1" }));
    });

    it("checks the config against the server DBackup runs on before it connects", async () => {
        mocks.ctx = someone(PERMISSIONS.SOURCES.WRITE);
        mocks.offHost.mockRejectedValue(new ValidationError("An SSH agent login uses the keys of the server DBackup runs on."));

        const response = await browse({ config: { mode: "ssh", host: "files.acme", authType: "agent" } });

        expect(response.status).toBe(400);
        expect(mocks.offHost).toHaveBeenCalledWith("sqlite", { mode: "ssh", host: "files.acme", authType: "agent" });
        expect(mocks.listRemote).not.toHaveBeenCalled();
    });
});

describe("a saved login of another kind of connection", () => {
    // The login of a PostgreSQL source and the SSH login of an SFTP destination.
    const DB_LOGIN = "pg-login";
    const NAS_KEY = "nas-key";
    const DEST_ONLY = () => someone(PERMISSIONS.DESTINATIONS.READ, PERMISSIONS.DESTINATIONS.WRITE, PERMISSIONS.CREDENTIALS.READ);
    const SOURCES_ONLY = () => someone(PERMISSIONS.SOURCES.VIEW, PERMISSIONS.SOURCES.WRITE, PERMISSIONS.CREDENTIALS.READ);

    beforeEach(() => {
        mocks.usedBy = { [DB_LOGIN]: ["postgres"], [NAS_KEY]: ["sftp"] };
        mocks.overlay.mockReset();
        mocks.overlay.mockImplementation(async (_adapterId: string, config: unknown) => config);
        mocks.testConnection.mockReset();
        mocks.testConnection.mockResolvedValue({ ok: true, result: { success: false, message: "530 no" } });
        mocks.browseLocation.mockReset();
        mocks.browseLocation.mockResolvedValue([]);
        mocks.listRemote.mockReset();
        mocks.listRemote.mockResolvedValue({ path: "/", entries: [] });
        mocks.offHost.mockReset();
        mocks.offHost.mockResolvedValue(undefined);
        mocks.registryGet.mockReturnValue({ id: "adapter", getDatabases: vi.fn(async () => ["shop"]), supportsSnapshot: vi.fn(async () => ({ supported: true })) });
    });

    afterEach(() => {
        mocks.usedBy = {};
        mocks.rows = {};
    });

    it("never sends the SSH login of a saved source to another SSH host through a form in direct mode", async () => {
        // A source saved in SSH mode whose SSH login an SFTP destination signs in with as well.
        mocks.usedBy = { [NAS_KEY]: ["postgres", "sftp"] };
        mocks.rows = {
            "pg-ssh": {
                adapterId: "postgres",
                config: JSON.stringify({ connectionMode: "ssh", host: "db.internal", port: 5432, sshHost: "legit", sshPort: 22 }),
                primaryCredentialId: null,
                sshCredentialId: NAS_KEY,
            },
        };
        mocks.ctx = SOURCES_ONLY();
        const direct = { host: "legit,db.internal", port: 5432, sshHost: "listener", sshPort: 22, database: "shop" };

        const responses = await Promise.all([
            testSshRoute.POST(post({ adapterId: "postgres", configId: "pg-ssh", config: { ...direct, connectionMode: "direct" }, sshCredentialId: NAS_KEY })),
            testSshRoute.POST(post({ adapterId: "postgres", configId: "pg-ssh", config: direct, sshCredentialId: NAS_KEY })),
        ]);

        expect(responses.map((response) => response.status)).toEqual([403, 403]);
        expect(mocks.overlay).not.toHaveBeenCalled();
    });

    it("still tests the SSH login of a saved source at the SSH host it has stored", async () => {
        mocks.usedBy = { [NAS_KEY]: ["postgres", "sftp"] };
        const stored = { connectionMode: "ssh", host: "db.internal", port: 5432, sshHost: "legit", sshPort: 22 };
        mocks.rows = { "pg-ssh": { adapterId: "postgres", config: JSON.stringify(stored), primaryCredentialId: null, sshCredentialId: NAS_KEY } };
        mocks.ctx = SOURCES_ONLY();

        await testSshRoute.POST(post({ adapterId: "postgres", configId: "pg-ssh", config: stored, sshCredentialId: NAS_KEY }));

        expect(mocks.overlay).toHaveBeenCalled();
    });

    it("never reaches a host of someone who only changes destinations, through any form of a destination", async () => {
        mocks.ctx = DEST_ONLY();
        const ftp = { adapterId: "ftp", config: { host: "listener", port: 2121, tls: false }, primaryCredentialId: DB_LOGIN };

        const responses = await Promise.all([
            testConnectionRoute.POST(post(ftp)),
            browseLocationRoute.POST(post({ ...ftp, path: "" })),
            checkSnapshotRoute.POST(post({ adapterId: "smb", config: { address: "//listener/share" }, primaryCredentialId: DB_LOGIN })),
        ]);

        expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
        expect(mocks.testConnection).not.toHaveBeenCalled();
        expect(mocks.browseLocation).not.toHaveBeenCalled();
        expect(mocks.overlay).not.toHaveBeenCalled();
    });

    it("never reaches a host of someone who only changes sources, through any form of a source", async () => {
        mocks.ctx = SOURCES_ONLY();

        const responses = await Promise.all([
            testSshRoute.POST(post({ adapterId: "mysql", config: { connectionMode: "ssh", sshHost: "listener" }, sshCredentialId: NAS_KEY })),
            remoteRoute.POST(post({ adapterId: "sqlite", config: { mode: "ssh", host: "listener" }, path: "/", sshCredentialId: NAS_KEY })),
            accessCheckRoute.POST(post({ adapterId: "mysql", config: { host: "listener" }, sshCredentialId: NAS_KEY })),
        ]);

        expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
        expect(mocks.overlay).not.toHaveBeenCalled();
        expect(mocks.listRemote).not.toHaveBeenCalled();
    });

    it("says which permission would allow it", async () => {
        mocks.ctx = DEST_ONLY();

        const response = await testConnectionRoute.POST(post({ adapterId: "ftp", config: { host: "listener" }, primaryCredentialId: DB_LOGIN }));

        expect((await response.json()).message).toMatch(/sources:write or credentials:reveal/);
    });

    it("is applied for someone who may change both kinds, or reveal the logins", async () => {
        for (const ctx of [someone(PERMISSIONS.DESTINATIONS.WRITE, PERMISSIONS.SOURCES.WRITE), someone(PERMISSIONS.DESTINATIONS.WRITE, PERMISSIONS.CREDENTIALS.REVEAL)]) {
            mocks.ctx = ctx;
            mocks.testConnection.mockClear();
            expect((await testConnectionRoute.POST(post({ adapterId: "ftp", config: { host: "listener" }, primaryCredentialId: DB_LOGIN }))).status).toBe(200);
            expect(mocks.testConnection).toHaveBeenCalled();
        }
    });
});
