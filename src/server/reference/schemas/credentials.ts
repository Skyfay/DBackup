import { z } from "zod";

import { moment, object } from "../describe";

export const CredentialType = z.enum(["USERNAME_PASSWORD", "SSH_KEY", "ACCESS_KEY", "TOKEN", "SMTP", "WEBHOOK", "OAUTH"]).meta({ id: "CredentialType", description: `
    Discriminator for the secret payload shape. The matching adapters are:
    - \`USERNAME_PASSWORD\`: MySQL, MariaDB, Postgres, MongoDB, MSSQL, Redis, FTP, SMB, WebDAV
    - \`SSH_KEY\`: SFTP, Rsync, and the SSH tunnel slot of any DB adapter
    - \`ACCESS_KEY\`: S3 (AWS, generic, R2, Hetzner)
    - \`TOKEN\`: Gotify, ntfy, Pushover, Telegram
    - \`SMTP\`: Email
    - \`WEBHOOK\`: Discord, Slack, Teams, generic webhook
    - \`OAUTH\`: Google Drive, Dropbox, OneDrive
` });

export const CredentialProfile = object({
    id: z.string(),
    name: z.string(),
    type: CredentialType,
    description: z.string().nullable(),
    createdAt: moment(),
    updatedAt: moment(),
    publicKey: z.string().optional().describe(`
        \`SSH_KEY\` profiles on private-key auth only. The \`authorized_keys\` line for the
        stored key, which is not a secret and needs no reveal permission.
    `),
    fingerprint: z.string().optional().describe("`SHA256:...` fingerprint of `publicKey`, matching `ssh-keygen -lf`."),
    usageCount: z.int().optional().describe("With `includeCounts=true` only. The connections using the profile, in either slot."),
    usedBy: z.array(z.string()).optional().describe("With `includeCounts=true` only. The adapter IDs of those connections, each once, like `mysql`."),
    secretStatus: z.record(z.string(), z.boolean()).optional().describe("Which secret fields hold a value, like `{ clientSecret: true, refreshToken: false }`, never the values themselves. An `OAUTH` profile with a `refreshToken` is connected."),
}).meta({ id: "CredentialProfile", description: "Sanitized credential profile (no secret payload)." });

export const UsernamePasswordData = object({ username: z.string(), password: z.string() }).meta({ id: "UsernamePasswordData" });

export const SshKeyData = object({
    username: z.string(),
    authType: z.enum(["password", "privateKey", "agent"]),
    password: z.string().optional().describe("Required when `authType = password`"),
    privateKey: z.string().optional().describe(`
        PEM-encoded private key. Required when \`authType = privateKey\`, unless \`generate\`
        is sent instead.
    `),
    passphrase: z.string().optional().describe("Optional passphrase for encrypted private keys"),
    publicKey: z.string().optional().describe(`
        The \`authorized_keys\` line for the stored private key. Derived by the server, which
        ignores any value a client sends. Absent when the private key cannot be read, for
        example an encrypted key stored without its passphrase.
    `),
    generate: object({
        keyType: z.enum(["ed25519", "rsa-4096", "ecdsa-p256", "ecdsa-p384"]),
        comment: z.string().optional().describe("Key comment written into the public key, e.g. `dbackup@prod`."),
        passphrase: z.string().optional().describe(`
            Optional. Encrypts the generated key and is stored with it, so it also becomes
            the profile's \`passphrase\`. A Rsync destination cannot use a key that has one.
        `),
    }).optional().describe(`
        Asks DBackup to generate the private key instead of sending one. Sent in place of
        \`privateKey\` and forces \`authType = privateKey\`. The response returns the public
        half, the private key never leaves the server.
    `),
}).meta({ id: "SshKeyData" });

export const AccessKeyData = object({ accessKeyId: z.string(), secretAccessKey: z.string() }).meta({ id: "AccessKeyData" });

export const TokenData = object({
    token: z.string().describe(`
        Bearer / API token. Internally aliased to \`appToken\`, \`accessToken\`,
        and \`botToken\` so it works with all token-using adapters.
    `),
}).meta({ id: "TokenData" });

export const SmtpData = object({ user: z.string(), password: z.string() }).meta({ id: "SmtpData" });

export const WebhookData = object({ url: z.string(), authHeader: z.string().optional() }).meta({ id: "WebhookData" });

export const OAuthData = object({
    clientId: z.string(),
    clientSecret: z.string(),
    refreshToken: z.string().optional().describe("Set by DBackup once the account is connected"),
}).meta({ id: "OAuthData" });

/** The secret of a profile, by its type. */
export const CredentialData = z.union([UsernamePasswordData, SshKeyData, AccessKeyData, TokenData, SmtpData, WebhookData, OAuthData]);
