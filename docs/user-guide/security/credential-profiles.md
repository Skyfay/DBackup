# Credential Profiles

Centralize the credentials your adapters use - usernames, passwords, SSH keys,
S3 access keys, API tokens, and SMTP logins - in one reusable, audited place.

## Overview

A **Credential Profile** is a named, type-tagged secret that adapters reference
instead of storing inline credentials in their own config. The same profile can
be reused across many adapters (e.g. one SSH key shared by 12 SFTP destinations),
which makes secret rotation a single edit instead of a 12-form chore.

```
Adapter Config (host, port, database, ...)
   │
   ├── primaryCredentialId ─→  Credential Profile (USERNAME_PASSWORD)
   └── sshCredentialId     ─→  Credential Profile (SSH_KEY)
```

Profiles live on the **Credentials** tab of the **Vault** page in the sidebar.
Encryption profiles live in the same vault on the **Encryption** tab.

## Credential Types

Each profile has a fixed `type` that defines its payload shape. Adapters declare
which type they accept, and the credential picker filters the list accordingly.

| Type | Payload | Used by |
|---|---|---|
| `USERNAME_PASSWORD` | `username`, `password`, neither with a line break, and no NUL in the password, which the MySQL tools would read as options of their own | MySQL, MariaDB, Postgres, MongoDB, MSSQL, Redis, FTP, SMB, WebDAV |
| `SSH_KEY` | `username`, `authType` (`password` / `privateKey` / `agent`), and `password` / `privateKey` / `passphrase` depending on `authType` | SFTP, Rsync, and the SSH tunnel slot of any DB adapter |
| `ACCESS_KEY` | `accessKeyId`, `secretAccessKey` | S3 (AWS, generic, R2, Hetzner) |
| `TOKEN` | `token` | Gotify, ntfy, Pushover, Telegram, Twilio |
| `SMTP` | `user`, `password` | Email |
| `WEBHOOK` | `url`, `authHeader` (optional) | Discord, Slack, Microsoft Teams, Generic Webhook |
| `OAUTH` | `clientId`, `clientSecret`, `refreshToken` (managed automatically after authorization) | Google Drive, Dropbox, Microsoft OneDrive |

::: info
The `OAUTH` profile type is managed automatically during the OAuth authorization flow - you do not need to fill the `refreshToken` field manually. After clicking **Authorize** in the adapter form, the token is stored in the vault and the picker updates automatically.
:::

Local Filesystem adapters do not use a credential profile.

::: warning SSH agent logins
An `SSH_KEY` profile with `authType` `agent` logs in with the SSH agent of the server DBackup runs on, and Rsync with its default keys too. Every connection that uses the profile takes a change of it at its next run, so only a platform admin signed in with a session creates such a profile or changes one, in the home tenant. Anyone else gets an error and uses a password or a private key instead. SFTP never asks the agent, a login of that kind fails there.
:::

## The Credentials Tab

The numbers on top count the profiles and their kinds, the profiles in use and by how many connections, the unused ones, the ones that need a look and the secrets revealed in the last 30 days.

Each profile is a row with:

| Column | Shows |
| :--- | :--- |
| **Profile** | Its name and description |
| **Type** | The kind of profile, like User and password or SSH login |
| **Used by** | The connections that log in with it, in either slot |
| **Stored** | What it holds without a secret: the user, the kind and fingerprint of an SSH key, the host of a webhook. An OAuth app that was never authorized shows in amber. |
| **Changed** | When it was last edited |

**Created** and **Revealed** can be switched on in the **Columns** menu. The **Type** and **Used by** filters and the chips **All**, **In use** and **Unused** narrow the list.

A click on a row opens a side panel with every connection that logs in with the profile, whether it answers and a link that opens it on the Connections page, the public key of an SSH profile, and when it was made, changed and last revealed, as far as the audit log still reaches. A right click on a row, or the button at its end, offers **Public key**, **Reveal secret**, **Edit** and **Delete**. Several selected profiles are deleted together, and the ones still in use are left out. A phone shows the profiles as cards.

## Creating a Profile

### Standalone

1. Open **Vault** in the sidebar and switch to the **Credentials** tab
2. Click **New profile**
3. Pick what you want to save. Every kind names the services that log in with it, and the search finds a kind by service as well. **Change type** at the top of the next step goes back to this list.
4. Give it a **Name** and, if it helps you find it later, a **Description**
5. Fill in the **Secret**. The fields follow the kind you picked, and the eye in a field shows what you typed.
6. Click the create button, which names the kind, like **Create SSH login**

### Inline from an adapter form

You can create a profile without leaving the source/destination dialog:

1. Open the adapter's create or edit dialog
2. Click **New** beside the **Login** field, or **New login** at the bottom of its list. For cloud drives the field is called **OAuth app**, for the SSH server **SSH login**.
3. The credential dialog opens stacked on top of the adapter form, named like the field and already set to the kind the field needs
4. Fill in name and secret and click **Create login**. The field picks the new profile, and your adapter form keeps everything you already entered

This is the fastest path during initial setup or when you need a fresh secret
for a single adapter.

## Picking a Profile

The **Login** field of a connection opens the saved profiles of the type its adapter accepts. Every row shows the profile's description and where it is in use, so two profiles with similar names are easy to tell apart.

- The profiles that your other connections of the same kind already use come first, under **Used by your MySQL connections** for a MySQL connection.
- The rest follow under **Others**, each with the kind of connection that uses it or **Not used yet**.
- **Edit** on a row opens the profile without leaving the form.
- **New login** at the bottom creates one without closing the form.
- **Use none** clears a login the adapter can do without, like the token of an ntfy topic. A connection that needs a login says so instead, like **Required for MySQL**.

## Generating an SSH Keypair

An `SSH_KEY` profile does not need a key made somewhere else. Set **Auth method** to **Private Key**, switch **Private key** to **Generate a new keypair**, and DBackup creates one when you save.

| Field | Description | Default |
|---|---|---|
| **Key type** | `Ed25519`, `RSA 4096`, `ECDSA P-256`, or `ECDSA P-384`. Ed25519 unless the host is too old to accept it. | `Ed25519` |
| **Comment** | Written into the public key so it stays identifiable in `authorized_keys`. | `dbackup@<profile-name>` |
| **Key passphrase** | Optional. Encrypts the private key with `bcrypt` and `aes256-ctr`, the same way `ssh-keygen` does. Stored with the key so backups still run unattended. | empty |

The key is generated on the server in OpenSSH format, so the private half never reaches a browser and is stored encrypted like any other secret. After saving, the dialog shows the public key with a copy button and a `.pub` download. Install that line in `~/.ssh/authorized_keys` on the target host before running a backup through the profile.

The public key is not a secret, so it stays available afterwards. **Public key** in the menu of the profile and its side panel show it again, along with the `SHA256:...` fingerprint that `ssh-keygen -lf` prints for the same key. Pasted keys get the same wherever DBackup can read the public half from them.

To rotate, edit the profile and generate again. Every adapter referencing the profile picks up the new key on its next operation, so install the new public key on the host first.

::: warning Rsync cannot use a passphrase-protected key
The Rsync destination drives the OpenSSH client with `BatchMode=yes`, which has no way to answer a passphrase prompt. This applies to pasted encrypted keys just as much as generated ones. Everywhere else, SFTP and every SSH tunnel, a passphrase works.
:::

## Slots: `primary` vs `ssh`

Every adapter has up to two slots:

- **Primary slot** - the credential the adapter uses to authenticate against
  the target system (DB user, S3 access key, SMTP login, ...)
- **SSH slot** - only present on adapters that support an SSH tunnel
  (DB adapters with SSH mode, MSSQL file-transfer over SSH). Always uses
  `SSH_KEY` profiles.

The resolver writes credential payloads to the correct field aliases per
adapter:

- `USERNAME_PASSWORD` writes both `user` and `username` so DB-style and
  storage-style adapters all see the value.
- `SSH_KEY` in the SSH slot uses `ssh*`-prefixed keys (`sshUsername`,
  `sshPassword`, `sshPrivateKey`, ...) when the adapter also has a primary
  slot - so SSH credentials never collide with the primary credentials.
- `TOKEN` writes the same value to `token`, `appToken`, `accessToken`, and
  `botToken` so all token-using notification adapters see it.

## Editing and Rotating Secrets

**Edit** in the menu of a profile or in its side panel lets you:

- Rename the profile
- Update the description
- **Rotate the secret payload** - all adapters referencing the profile
  immediately use the new value on their next operation, no per-adapter
  reconfiguration

Rotating a profile takes effect in real time. There is no caching layer.

## Reference Tracking and Safe Deletion

The **Used by** column names the connections that point to a profile, in
either slot. Deleting a profile that is still in use is refused with a
`409 Conflict`. The dialog names every connection with a link that opens it,
and **Delete profile** stays off until none uses the profile anymore.

A deleted profile waits in [Recently deleted](/user-guide/admin/recently-deleted) for 30 days with its secret. With the right to change the tenant settings, tick **Delete it permanently now** for a login that leaked.

Adapters whose required primary credential is missing (e.g. you deleted a
profile by force, or imported a config without profiles) are flagged as
**OFFLINE** with `lastError = "No credential profile assigned"` and surface
in an upgrade banner on the Sources/Destinations page.

## Permissions

Credential management uses a dedicated permission group, separate from the
adapter and encryption permissions:

| Permission | Allows |
|---|---|
| `CREDENTIALS.READ` | List and view sanitized profiles (no secret payload), including the public key of an SSH profile |
| `CREDENTIALS.WRITE` | Create and update profiles, including rotating the secret |
| `CREDENTIALS.DELETE` | Delete profiles (still subject to the reference check) |
| `CREDENTIALS.REVEAL` | View the decrypted secret payload via the eye action / API |

`REVEAL` is intentionally split from `READ` so you can let operators assign
credentials to adapters without exposing the raw secrets to them. **Reveal
secret** shows each field of the profile with a copy button, and every reveal
is recorded in the audit log before the secret leaves the server.

A connection form can send a saved login to a host the person filling it in chooses, for
example with **Test connection**. So without `CREDENTIALS.REVEAL` a login is only applied by
someone who may change every kind of connection that already signs in with it. Someone who only
manages destinations cannot test an FTP form with the login of a database source.

::: warning A login no connection uses yet
Until a profile is assigned to its first connection, anyone who may change a kind of connection
that accepts its type can apply it to a form of that kind and send it to a host of their own.
Database sources share `USERNAME_PASSWORD` with FTP, SMB and WebDAV, and `SSH_KEY` sits in the
SSH mode of a source and in SFTP and Rsync. Assign a new profile right after creating it, and
grant `CREDENTIALS.READ`, which lists the profiles, only to people you also trust with changing
connections.
:::

The logins of the destination the [configuration backup](/user-guide/features/system-backup)
writes to are revealed, changed and authorized again only by a platform admin, since
they lead to a file with every secret of the instance. Everyone else may still pick
them for a connection, and an API key never reveals or changes them.

## Encryption at Rest

Profile payloads are stored AES-256-GCM encrypted in SQLite, using the same
system master key (`ENCRYPTION_KEY` env var) that protects adapter configs.
The plaintext only ever exists in memory during a runtime resolve or an
explicit reveal call.

## API

The full REST surface is documented in the [API Reference](/user-guide/features/api-reference)
under the `Vault` tag. The endpoints are:

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/credentials` | Optional `?type=` filter. `?includeCounts=true` adds where each profile is used |
| `POST` | `/api/credentials` | Create |
| `GET` | `/api/credentials/{id}` | Sanitized |
| `PUT` | `/api/credentials/{id}` | Update / rotate |
| `DELETE` | `/api/credentials/{id}` | `409` if referenced |
| `GET` | `/api/credentials/{id}/usage` | List adapter references |
| `GET` | `/api/credentials/{id}/reveal` | Audited, requires `CREDENTIALS.REVEAL` |
| `GET` | `/api/vault/credentials` | Every profile with the connections that use it, what it holds and its audit facts, for the Vault page. Requires `vault:read` and `credentials:read` |

## Related

- [Encryption Vault](/user-guide/security/encryption) - Manage backup encryption
  profiles in the same vault
- [Recovery Kit](/user-guide/security/recovery-kit) - Offline decryption tools
- [API Keys](/user-guide/features/api-keys) - Authenticate against the API
