import { createHash } from "crypto";
import type { PrismaClient } from "@prisma/client";
import { encrypt } from "@/lib/crypto";
import { seedTrash } from "./extras-trash";
import { tenantNotificationKey } from "@/services/notifications/tenant-notification-settings";

/** An address of the documentation range. Nothing answers there, and no test dials it. */
export const HOST = "192.0.2.10";
/** The one file at the destinations of Acme, with the folder of its job. */
export const BACKUP = "Nightly shop/dump.sql";
/** A copy of the database of DBackup at the destination of the home tenant. */
export const CONFIG_BACKUP = "config-backups/config_backup_2026-10-18.db.gz.enc";
/** The links of the invitations to Acme. */
export const INVITATION_TOKEN = "acme-invitation-token-of-the-matrix";

/** The configs of the connections, a server of their own each, as a form sends them too. */
export const CONFIG = {
    database: { connectionMode: "direct", host: HOST, port: 3306, user: "backup", password: "test", database: "shop" },
    storage: { host: HOST, port: 22, username: "backup", authType: "password", password: "test", pathPrefix: "/backups" },
    notification: { host: HOST, port: 587, secure: "starttls", from: "backup@acme.example", to: "ops@acme.example" },
};

/** The saved login of each connection that signs in with one. */
const LOGINS: Record<string, string> = { "free-source": "acme-credential", "free-sqlite": "ssh-login", "free-storage": "ssh-login", "shared-storage": "shared-login" };

/** The addresses of a sign-in provider. */
export const PROVIDER = {
    issuer: "https://login.acme.example", authorizationEndpoint: "https://login.acme.example/authorize",
    tokenEndpoint: "https://login.acme.example/token", userInfoEndpoint: "https://login.acme.example/userinfo", jwksEndpoint: "",
};

const later = () => new Date(Date.now() + 86_400_000);
const text = (value: unknown) => JSON.stringify(value);
/** The start of a PNG, enough for what reads the type of a picture from its bytes. */
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89]);

/**
 * Rows the sweeps do not need, for the calls that only reach their work with them: records no job
 * uses, so they can go, connections with a server behind them, and what an admin shares, invites
 * to or signs in with. `folder` is the one the local folder of Acme points to.
 */
export async function seedExtras(base: PrismaClient, folder: string): Promise<void> {
    const tenantId = "acme";
    // A login of its own for each side of a share, which the login of a shared destination never is.
    const sshLogin = (owner: string, id: string) => base.credentialProfile.create({ data: { tenantId: owner, id, name: `SSH ${id}`, type: "SSH_KEY", data: encrypt(text({ username: "backup", authType: "password", password: "test" })) } });
    for (const [owner, id] of [[tenantId, "ssh-login"], [tenantId, "shared-login"], ["default", "home-login"]]) await sshLogin(owner, id);
    await base.adapterConfig.update({ where: { id: "acme-source" }, data: { config: text(CONFIG.database), primaryCredentialId: "acme-credential" } });
    await base.adapterConfig.update({ where: { id: "acme-nas" }, data: { adapterId: "sftp", config: text(CONFIG.storage), primaryCredentialId: "ssh-login" } });
    await base.adapterConfig.update({ where: { id: "acme-mail" }, data: { config: text(CONFIG.notification) } });
    const connections = [
        ["free-source", "database", "mysql", CONFIG.database], ["free-storage", "storage", "sftp", CONFIG.storage], ["free-mail", "notification", "email", CONFIG.notification],
        ["free-sqlite", "database", "sqlite", { mode: "ssh", path: "/srv/shop.db", host: HOST, port: 22, username: "backup", authType: "password", password: "test" }],
        ["shared-storage", "storage", "sftp", { ...CONFIG.storage, host: "192.0.2.20" }], ["shared-mail", "notification", "email", CONFIG.notification],
        ["local-folder", "storage", "local-filesystem", { basePath: folder }], ["local-docker", "storage", "docker-volume", { connectionMode: "direct" }],
        ["remote-docker", "storage", "docker-volume", { connectionMode: "ssh", sshHost: HOST, sshPort: 22, sshUsername: "backup", sshAuthType: "password", sshPassword: "test" }],
    ] as const;
    for (const [id, type, adapterId, config] of connections) await base.adapterConfig.create({ data: { tenantId, id, name: `Unused ${id}`, type, adapterId, config: text(config), primaryCredentialId: LOGINS[id] } });
    await base.adapterConfig.create({ data: { tenantId: "default", id: "home-mail", name: "Home mail", type: "notification", adapterId: "email", config: text(CONFIG.notification) } });
    await base.adapterConfig.create({ data: { tenantId: "default", id: "home-storage", name: "Home storage", type: "storage", adapterId: "sftp", config: text(CONFIG.storage), primaryCredentialId: "home-login" } });
    await base.adapterConfig.create({ data: { tenantId: "default", id: "home-sqlite", name: "Home database", type: "database", adapterId: "sqlite", config: text({ mode: "local", path: `${folder}/shop.db` }) } });

    await base.credentialProfile.create({ data: { tenantId, id: "free-credential", name: "Unused login", type: "USERNAME_PASSWORD", data: "{}" } });
    await base.encryptionProfile.create({ data: { tenantId, id: "free-key", name: "Unused key", secretKey: "test" } });
    await base.encryptionProfile.create({ data: { id: "home-key", tenantId: "default", name: "Home key", secretKey: "test" } });
    await base.group.create({ data: { tenantId, id: "free-group", name: "Unused group", permissions: "[]" } });
    await base.execution.create({ data: { tenantId, id: "acme-pending", jobId: "acme-job", status: "Pending", logs: "[]" } });
    const pending = [[tenantId, "acme-pending-restore", "Restore"], [tenantId, "acme-pending-check", "Verification"], ["default", "home-pending-task", "IntegrityCheck"], ["default", "home-pending-config", "System Restore"]];
    for (const [owner, id, type] of pending) await base.execution.create({ data: { tenantId: owner, id, type, status: "Pending", logs: "[]" } });
    await base.execution.create({ data: { tenantId, id: "acme-check", type: "Verification", status: "Success", logs: "[]" } });

    // People without any right, so whoever manages the accounts may change them.
    await base.group.create({ data: { tenantId: "globex", id: "globex-plain", name: "Plain", permissions: "[]" } });
    const people = [["member", [[tenantId, "free-group"]]], ["member-of-both", [[tenantId, "free-group"], ["globex", "globex-plain"]]]] as const;
    for (const [id, memberships] of people) {
        await base.user.create({
            data: {
                id, name: id, email: `${id}@acme.example`, emailVerified: true, passkeyTwoFactor: true, twoFactorEnabled: true, createdAt: new Date(), updatedAt: new Date(),
                memberships: { create: memberships.map(([tenant, groupId]) => ({ tenantId: tenant, groupId })) },
                sessions: { create: { id: `${id}-session`, token: `${id}-session`, expiresAt: later(), createdAt: new Date(), updatedAt: new Date() } },
            },
        });
    }
    await base.avatar.create({ data: { userId: "acme-user", mimeType: "image/png", size: PNG.length, data: Buffer.from(PNG) } });
    await base.avatar.create({ data: { userId: "probe", mimeType: "image/png", size: PNG.length, data: Buffer.from(PNG) } });
    await base.loginImage.create({ data: { fileName: "login.png", mimeType: "image/png", size: PNG.length, data: Buffer.from(PNG) } });
    await base.systemSetting.create({ data: { key: "signin.loginLook", value: "image" } });
    for (const [key, channel] of [["notifications.config", "home-mail"], [tenantNotificationKey(tenantId), "acme-mail"]]) await base.systemSetting.create({ data: { key, value: text({ globalChannels: [channel], events: {} }) } });
    await base.tenantLogo.create({ data: { tenantId, mimeType: "image/png", size: PNG.length, data: Buffer.from(PNG) } });

    await base.tenant.create({ data: { id: "empty", name: "Empty" } });
    for (const [id, tenant, groupId, token] of [["acme-invitation", tenantId, "free-group", INVITATION_TOKEN], ["globex-invitation", "globex", "globex-plain", "another-token"]]) {
        await base.tenantInvitation.create({ data: { id, tenantId: tenant, groupId, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: later(), createdById: "root" } });
    }
    await base.platformGroup.create({ data: { id: "free-platform-group", name: "Unused", platformPermissions: "[]", tenantPermissions: "[]", allTenants: false, tenants: { create: { tenantId } } } });
    for (const id of ["template", "second-template"]) {
        await base.tenantGroupTemplate.create({ data: { id, name: `Support ${id}`, permissions: "[]", tenants: { create: { tenantId } } } });
        await base.group.create({ data: { tenantId, id: `group-of-${id}`, name: `Support ${id}`, permissions: "[]", templateId: id } });
    }
    for (const id of ["provider", "free-provider"]) await base.ssoProvider.create({ data: { id, providerId: id, type: "oidc", adapterId: "generic", name: id, issuer: "https://login.acme.example", enabled: true, adapterConfig: text(PROVIDER) } });
    // The two who call sign in with a password too, have a login of the provider and a key.
    for (const userId of ["probe", "root"]) {
        for (const providerId of ["credential", "provider"]) await base.account.create({ data: { id: `${userId}-${providerId}`, accountId: `${userId}-${providerId}`, providerId, userId, password: providerId === "credential" ? "no hash" : null, createdAt: new Date(), updatedAt: new Date() } });
        await base.apiKey.create({ data: { tenantId, id: `${userId}-key`, name: `Key of ${userId}`, prefix: "dbackup_probe", hashedKey: `${userId}-key`, permissions: "[]", userId } });
    }
    await seedTrash(base);

    // The server of Acme gives one database by name and others by a rule.
    const validFrom = new Date("2026-11-01T00:00:00.000Z");
    await base.databaseAssignment.create({ data: { id: "assignment", sourceId: "acme-source", databaseName: "shop", tenantId: "globex", validFrom, onDemandPerDay: 2 } });
    await base.databaseAssignmentRule.create({ data: { id: "rule", sourceId: "acme-source", pattern: "globex_*", tenantId: "globex", validFrom } });
    await base.sharedServer.create({ data: { tenantId, id: "free-source", name: "Unused source", adapterId: "mysql" } });
    for (const id of ["shared-storage", "shared-mail"]) await base.connectionShare.create({ data: { id, tenantId, tenants: { create: { tenantId: "globex" } } } });
    // And Globex shares a server and a channel with Acme.
    await base.databaseAssignment.create({ data: { id: "assignment-to-acme", sourceId: "globex-source", databaseName: "crm", tenantId, validFrom, onDemandPerDay: 5 } });
    await base.adapterConfig.create({ data: { tenantId: "globex", id: "globex-second-mail", name: "Second mail", type: "notification", adapterId: "email", config: text(CONFIG.notification) } });
    for (const id of ["globex-mail", "globex-second-mail"]) {
        await base.connectionShare.create({ data: { id, tenantId: "globex", tenants: { create: { tenantId } } } });
        await base.channelRecipients.create({ data: { tenantId, configId: id, recipients: text(["ops@acme.example"]) } });
    }
}
