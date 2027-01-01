# SQLite

Configure SQLite databases for backup, both local files and remote via SSH.

## Overview

SQLite is a file-based database. DBackup supports two modes:

| Mode | Description |
| :--- | :--- |
| **Local** | SQLite file on the same machine as DBackup |
| **SSH** | SQLite file on a remote server via SSH |

## Configuration

::: info SSH Credential Profile (SSH mode only)
SQLite in SSH mode requires an `SSH_KEY` [Credential Profile](/user-guide/security/credential-profiles). Create one in **Vault → Credentials** before saving the source. Local mode does not require a credential profile.
:::

### Local Mode

| Field | Description |
| :--- | :--- |
| **Where the file is** | Pick **This machine** |
| **Database file** | Absolute path to the `.sqlite` or `.db` file. **Add another file** adds more, see [Several Files](#several-files) |

Local mode reads a file of the server DBackup runs on, so only a platform admin, signed in with a session in the home tenant, adds, changes, copies or tests such a source, and **This machine** is offered to nobody else. Anyone else opens it read-only and may still pick it in a job, see [Connections to the Server DBackup Runs On](/user-guide/admin/tenants#connections-to-the-server-dbackup-runs-on). No backup or restore reads or writes DBackup's own database, a file in its folder or in its temporary folder, also through a symbolic link, whoever saved the source.

The folder button beside **Database file** opens a browser that starts where the field points. It marks the SQLite files, dims the rest and leaves hidden files out until you ask for them. **Type a path** jumps straight to a folder you know.

### SSH Mode

| Field | Description |
| :--- | :--- |
| **Where the file is** | Pick **Over SSH** |
| **SSH host** | SSH server hostname, in the **SSH server** part |
| **Port** | SSH port (default: `22`) |
| **SSH login** | `SSH_KEY` credential profile (username + key or password) |
| **Database file** | Remote path to the SQLite file, in the **Database file** part. The folder button browses the server over SSH, and **Add another file** adds more files |
| **sqlite3 binary** | Remote path to the `sqlite3` binary (default: `sqlite3`) |

### Several Files

An app that keeps its data in several SQLite files, like NetBird with `store.db`, `events.db` and `idp.db`, needs one connection. **Add another file** adds a row for each.

- A job backs up every file of the connection, also the ones added later, or the ones you pick in it.
- Jobs, backups and restores show a file under its file name. When two files are called the same, the later one gets its folder in front, like `app2-data.db`, and the form shows that name under the path.
- A file keeps its name when its folder changes or when another file of that name is added. A file with another file name counts as another database, so pick it again in the jobs that select their databases.
- The files are backed up one after the other, not at the same moment.

## Local Mode Setup

### Docker Configuration

When running DBackup in Docker, mount the **directory** containing the SQLite database - not the file itself:

```yaml
services:
  dbackup:
    volumes:
      - /path/to/app/data:/data/app
```

Then configure the source with path `/data/app/data.db` (or whatever the filename is inside that directory).

::: warning Mount the directory, not the file
DBackup uses the SQLite Online Backup API (`.backup`), which requires access to the WAL (`-wal`) and SHM (`-shm`) companion files that live alongside the database file. A file-level bind mount (`/host/data.db:/container/data.db`) only exposes the single `.db` file and causes **"attempt to write a readonly database"** errors when WAL/SHM files are needed.

Always mount the parent directory so all companion files are accessible.
:::

### File Permissions

Ensure DBackup can read the file:
```bash
chmod 644 /path/to/database.db
```

## SSH Mode Setup

1. Create an `SSH_KEY` credential profile in **Vault → Credentials** ([guide](/user-guide/security/credential-profiles))
2. Pick **Over SSH** under **Where the file is**
3. In the **SSH server** part, enter host and port
4. Pick the credential profile under **SSH login**
5. In the **Database file** part, enter the remote path to the SQLite file

::: tip Auth types in the credential profile
The `SSH_KEY` profile supports Password, Private Key (PEM), and SSH Agent. Configure the auth type when creating the profile.
:::

## How It Works

DBackup uses the SQLite Online Backup API (`.backup` command), once for each database file:

```bash
sqlite3 /path/to/database.db ".backup /tmp/backup.db"
```

The API is safe to run while the app uses the database. It produces a consistent binary snapshot, also in WAL mode. Each file is a dump of its own in the backup, so a restore brings back one of them alone.

Over SSH, `sqlite3` runs on the remote server and writes the snapshot into a temporary file there. DBackup fetches it over the same connection and removes it. Compression and encryption happen on the DBackup side.

## Troubleshooting

### File Not Found

```
Error: unable to open database file
```

**Solutions**:
1. Verify the path is correct
2. Check file permissions
3. For Docker, ensure volume is mounted

### SSH Connection Failed

```
Error: Connection refused
```

**Solutions**:
1. Check SSH server is running
2. Verify port number
3. Check firewall rules
4. Test with `ssh user@host` manually

### Permission Denied (SSH)

```
Error: Permission denied (publickey,password)
```

**Solutions**:
1. Verify credentials
2. Check SSH key format (must be PEM/OpenSSH)
3. Ensure user has shell access

### sqlite3 Not Found

```
Error: sqlite3: command not found
```

**Solutions**:
1. Install SQLite on the remote server
2. Or specify full path in "SQLite Binary" field:
   ```
   /usr/bin/sqlite3
   ```

## Restore

Start the restore from **Backups** and pick the SQLite connection it goes into, see [Restore](/user-guide/features/restore).

- A name the connection has goes into the file of that database. The current state is kept beside it as `<file>.bak-<timestamp>`.
- Any other name becomes a new file of that name in the folder of the original.
- With the permission **Change databases**, a file over SSH goes to any path, also into a new folder. On the server DBackup runs on only a platform admin picks another folder. See [Path of a File](/user-guide/features/restore#path-of-a-file).

`sqlite3` writes the backup into the existing file and takes its locks. An app that has the file open reads the restored data afterwards, and the file keeps its owner and its permissions. DBackup needs write access to the file and to its folder. Still, stop the app where you can, since it may hold old data in its own memory. With several files of one app, stop it for the whole restore, because the files are restored one after the other.

### Another Page Size

```
The backup has another page size than the database, so no app may have the database open.
```

**Solution:** Stop the app that uses the database and restore again. SQLite cannot change the page size of a database in WAL mode while it is open. The database stays as it was until then.

## Next Steps

- [Encrypt your backups](/user-guide/security/encryption)
- [Restore a backup](/user-guide/features/restore)
