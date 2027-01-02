# Storage Adapters

Storage adapters handle file operations: upload, download, list, and delete.

## Available Adapters

| Adapter | ID | Description |
| :--- | :--- | :--- |
| Local | `local-filesystem` | Local filesystem |
| S3 Generic | `s3-generic` | Any S3-compatible storage |
| AWS S3 | `s3-aws` | Amazon S3 |
| Cloudflare R2 | `s3-r2` | Cloudflare R2 |
| Hetzner | `s3-hetzner` | Hetzner Object Storage |
| SFTP | `sftp` | SSH File Transfer |
| SMB | `smb` | SMB/CIFS network shares |
| WebDAV | `webdav` | WebDAV (Nextcloud, ownCloud, Apache, etc.) |
| FTP / FTPS | `ftp` | FTP with optional TLS encryption |
| Rsync (SSH) | `rsync` | Rsync over SSH (delta transfers) |
| Google Drive | `google-drive` | Google Drive via OAuth 2.0 |
| Dropbox | `dropbox` | Dropbox via OAuth 2.0 |
| OneDrive | `onedrive` | Microsoft OneDrive via OAuth 2.0 |
| Docker Volumes | `docker-volume` | Docker volume contents. Directory source only - see below |

## Roles

A storage config is either a backup destination or a directory source, never both. That is
normally the user's choice, because most storage serves either end equally well. An adapter
that only works one way round declares it on its **definition**, not on the runtime adapter:

```typescript
{
  id: "docker-volume", type: "storage", group: "Containers", name: "Docker Volumes",
  supportedRoles: [STORAGE_ROLES.SOURCE],
  configSchema: DockerVolumeSchema,
}
```

It lives on the definition because the role picker runs in the browser, and definitions are
plain data - importing the runtime adapters there would pull ssh2 and the cloud SDKs into
the client bundle. `validateStorageRole` enforces it on all three write paths: create,
update, and clone, the last of which exists specifically to produce a config with the
opposite role.

## Preparing a source before it is read

Some sources cannot be read as they are. A Docker volume is only reachable from inside a
container, and an SMB share can offer a point-in-time shadow copy instead of a live tree.
Both go through the same three optional members:

```typescript
supportsSnapshot?(config, remotePath): Promise<{ supported: boolean; message: string }>;
createSnapshot?(config, remotePaths: string[], options?): Promise<SnapshotHandle>;
releaseSnapshot?(config, handle): Promise<void>;

/** Prepare unconditionally, rather than only when the config asks for it. */
alwaysSnapshot?: true;

/** Group this adapter's sources so shared preparation happens once. */
planSourceGroups?(config, remotePaths: string[]): Promise<string[][]>;
```

The handle's `configOverride` is merged onto the config the collection reads through, which
is how a prepared source hands its state to `downloadDirectory` without the runner knowing a
connection exists.

`planSourceGroups` exists for preparation that reaches beyond the source itself. Backing up
a container volume means stopping the containers holding it, two volumes of one container
must stop it once rather than twice, and a container whose volumes are done should start
again without waiting out the rest of the job. The runner collects each returned group in
turn and releases it as soon as the group is finished - which is why an adapter without this
member behaves exactly as it always did, with one source per group.

The returned partition has to cover the given paths exactly once. A dropped path is a
directory missing from a backup that would otherwise report success, so the runner refuses
it before anything is collected.

## Names a source lists

The server of a directory source may belong to a customer and answer a listing with anything,
like `../../data/dbackup.db` or a name with a NUL in it. A name is a file of the collection
folder only once `collectedPathProblem` in `src/lib/archive/collected-paths.ts` finds nothing
wrong with it. The generic collection, Rsync and Docker volumes refuse every other name before
they fetch, link or carry anything under it (`refuseListedNames`, `resolveCollectedPath`), and
report it as a failure, which makes the run *Partial*. A new `downloadDirectory` does the same.

The runner does not take that on trust. `checkCollectedEntries` in
`src/lib/runner/steps/collected-entries.ts` checks every name again for every adapter, and the
hash of the collection and the archive writer read a file only through `openCollectedFile` in
`src/lib/archive/collected-file.ts`: a regular file whose real path lies inside the collection
folder, opened without following a link. A link of the source stays an entry with its
`linkTarget` and is never read.

A listing is kept in memory until the collection is done, so it is bounded too, by
`src/lib/adapters/storage/common/listing-limits.ts`: at most 10 million entries (the line limit of
an index a restore reads back), no path or link target longer than 32 KB, and at most 2 GB of paths
and link targets together (`LISTING_MAX_TOTAL_BYTES`, the most inflated index a restore reads). The walkers of SFTP,
FTP, S3, Rsync, Docker volumes, WebDAV, SMB, Google Drive, OneDrive and Dropbox count with
`createListingGuard` as they go, every folder included, and stop the walk at the limit, and
`listTreeForCollection` checks the result of every adapter the same way, so a new `listTree` or
`list` that serves a collection is held to it either way. A walker never goes back up: it goes down
only into a folder whose name `descendableName` takes (no `/`, not of dots alone), WebDAV only into
a folder strictly below the one it lists and never into one it read before, Google Drive never into
a folder id twice, and a paged listing ends at a page token handed out twice or after a run of
empty pages (`createPageGuard`), and refuses a token longer than 16 KB or tokens past 64 MB in all.
An entry counts before a walker drops it, so S3 passes a folder marker to the guard too, and a server
that answers pages of markers alone stops at the limit. The answer of a server for one folder is
bounded where the walker reads it whole: a WebDAV `PROPFIND` at 256 MB (`listDavFolder` in
`webdav-listing.ts`, which reads it in place of `getDirectoryContents`), an FTP `LIST` at 40 MB
(`FTP_MAX_LISTING_BYTES`, passed to basic-ftp), one S3 `ListObjectsV2` page of 1000 keys at 16 MB
(`sendListPage` in `s3-listing.ts`, a middleware that reads the answer before the SDK does), and every
other answer of an S3 server the SDK reads itself at 1 MB, see "The answers of an S3 server" below. Past a limit the source
fails with a message that names the limit. The size of a collected file is the one its hash read
(`hashCollectedFile`), never the size the listing reported, see "Small-file bundling" in the
archive format.

## Keeping a library at arm's length

`storage/docker/` is worth reading as a pattern for an adapter built on a client library.
Everything above `engine/dockerode-engine.ts` speaks volumes and containers, that one file
speaks dockerode, and a lint guard holds the line. The point is not a second implementation
- there will not be one - but that the grouping, the container bookkeeping and the crash
recovery are testable against a fake with fourteen methods instead of a mock reproducing
`getVolume(...).remove()`.

## Interface

```typescript
interface StorageAdapter {
  id: string;
  type: "storage";
  name: string;

  // Core operations
  upload(
    config: unknown,
    localPath: string,
    remotePath: string,
    onProgress?: (percent: number) => void,
    onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void,
    options?: UploadOptions
  ): Promise<boolean>;

  download(
    config: unknown,
    remotePath: string,
    localPath: string,
    onProgress?: (processed: number, total: number) => void,
    onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void
  ): Promise<boolean>;

  list(config: unknown, path: string): Promise<FileInfo[]>;
  delete(config: unknown, path: string): Promise<boolean>;

  // Optional: removes a folder only while it is empty, never the folder the destination is set to.
  // The cleanup of a customer's backups on a shared destination removes the folders they leave.
  // Implemented by: Local Filesystem, SFTP, FTP
  deleteEmptyFolder?(config: unknown, path: string): Promise<boolean>;

  // Connection tests
  test?(config: unknown): Promise<TestResult>;  // Full write/delete test (~15 s timeout)
  ping?(config: unknown): Promise<TestResult>;  // Lightweight check — no test file written

  // Optional: native checksum verification (avoids full re-download)
  // Implemented by: S3, Google Drive, OneDrive
  verifyChecksum?(
    config: unknown,
    remotePath: string,
    checksums: { sha256?: string; md5?: string }
  ): Promise<boolean>;

  // Optional: persistent session for multiple uploads in one job run
  // Avoids reconnecting for each destination file
  openSession?(
    config: unknown,
    onLog?: (msg: string, level?: LogLevel, type?: LogType, details?: string) => void
  ): Promise<StorageSession>;

  // Optional: read small files directly (used for .meta.json sidecar retrieval)
  read?(config: unknown, path: string): Promise<string | null>;
}
```

::: info No `configSchema` on the adapter
The Zod schema lives in `src/lib/adapters/definitions/storage.ts`, registered in `ADAPTER_DEFINITIONS`. It is not a property on the adapter instance.
:::

::: tip `ping()` vs `test()`
`ping()` is used by the health check system (every minute) — it must be fast and must not write any files to storage. `test()` is used for manual "Test Connection" clicks and may write and delete a test file (~15 s timeout). If `ping()` is not implemented, the health check falls back to `test()`.
:::

## FileInfo Interface

```typescript
interface FileInfo {
  name: string;           // Filename only
  path: string;           // Full path
  size: number;           // Size in bytes
  lastModified: Date;     // Last modified
  locked?: boolean;       // Locked from deletion
}
```

## Local Adapter

Simple filesystem operations:

```typescript
const LocalAdapter: StorageAdapter = {
  id: "local-filesystem",
  type: "storage",
  name: "Local Storage",
  configSchema: LocalStorageSchema,

  async upload(config, localPath, remotePath) {
    const validated = LocalSchema.parse(config);
    const fullPath = path.join(validated.basePath, remotePath);

    // Ensure directory exists
    await mkdir(path.dirname(fullPath), { recursive: true });

    // Copy file
    await copyFile(localPath, fullPath);
  },

  async download(config, remotePath, localPath) {
    const validated = LocalSchema.parse(config);
    const fullPath = path.join(validated.basePath, remotePath);
    await copyFile(fullPath, localPath);
  },

  async list(config, dirPath) {
    const validated = LocalSchema.parse(config);
    const fullPath = path.join(validated.basePath, dirPath);

    const entries = await readdir(fullPath, { withFileTypes: true });

    return Promise.all(
      entries.map(async (entry) => {
        const stats = await stat(path.join(fullPath, entry.name));
        return {
          name: entry.name,
          path: path.join(dirPath, entry.name),
          size: stats.size,
          modifiedAt: stats.mtime,
          isDirectory: entry.isDirectory(),
        };
      })
    );
  },

  async delete(config, filePath) {
    const validated = LocalSchema.parse(config);
    const fullPath = path.join(validated.basePath, filePath);
    await unlink(fullPath);
  },

  async test(config) {
    const validated = LocalSchema.parse(config);

    try {
      await access(validated.basePath);
      return { success: true, message: "Path accessible" };
    } catch {
      return { success: false, message: "Path not accessible" };
    }
  },

  async read(config, filePath) {
    const validated = LocalSchema.parse(config);
    const fullPath = path.join(validated.basePath, filePath);
    return readFile(fullPath, "utf-8");
  },
};
```

## S3 Adapter

Uses AWS SDK for S3-compatible storage:

```typescript
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

const S3Adapter: StorageAdapter = {
  id: "s3-generic",
  type: "storage",
  name: "S3 Compatible",
  configSchema: S3GenericSchema,

  async upload(config, localPath, remotePath) {
    const validated = S3Schema.parse(config);
    const client = createS3Client(validated);

    const fileStream = createReadStream(localPath);

    // Use multipart upload for large files
    const upload = new Upload({
      client,
      params: {
        Bucket: validated.bucket,
        Key: remotePath,
        Body: fileStream,
      },
    });

    await upload.done();
  },

  async download(config, remotePath, localPath) {
    const validated = S3Schema.parse(config);
    const client = createS3Client(validated);

    const response = await client.send(
      new GetObjectCommand({
        Bucket: validated.bucket,
        Key: remotePath,
      })
    );

    const fileStream = createWriteStream(localPath);
    await pipeline(response.Body as Readable, fileStream);
  },

  async list(config, prefix) {
    const validated = S3Schema.parse(config);
    const client = createS3Client(validated);

    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: validated.bucket,
        Prefix: prefix,
      })
    );

    return (response.Contents || []).map((item) => ({
      name: path.basename(item.Key!),
      path: item.Key!,
      size: item.Size || 0,
      modifiedAt: item.LastModified || new Date(),
      isDirectory: false,
    }));
  },

  async delete(config, filePath) {
    const validated = S3Schema.parse(config);
    const client = createS3Client(validated);

    await client.send(
      new DeleteObjectCommand({
        Bucket: validated.bucket,
        Key: filePath,
      })
    );
  },

  async test(config) {
    const validated = S3Schema.parse(config);
    const client = createS3Client(validated);

    try {
      await client.send(
        new ListObjectsV2Command({
          Bucket: validated.bucket,
          MaxKeys: 1,
        })
      );
      return { success: true, message: "S3 connection successful" };
    } catch (error) {
      return { success: false, message: `S3 error: ${error}` };
    }
  },

  async read(config, filePath) {
    const validated = S3Schema.parse(config);
    const client = createS3Client(validated);

    const response = await client.send(
      new GetObjectCommand({
        Bucket: validated.bucket,
        Key: filePath,
      })
    );

    return response.Body!.transformToString();
  },
};

function createS3Client(config: S3Config): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
    forcePathStyle: config.forcePathStyle,
  });
}
```

## SFTP Adapter

Uses `ssh2-sftp-client` for SSH file transfers:

```typescript
import SftpClient from "ssh2-sftp-client";

const SFTPAdapter: StorageAdapter = {
  id: "sftp",
  type: "storage",
  name: "SFTP",
  configSchema: SFTPSchema,

  async upload(config, localPath, remotePath) {
    const validated = SFTPSchema.parse(config);
    const sftp = new SftpClient();

    try {
      await sftp.connect({
        host: validated.host,
        port: validated.port,
        username: validated.username,
        password: validated.password,
        privateKey: validated.privateKey,
      });

      const fullPath = path.join(validated.basePath || "", remotePath);

      // Ensure directory exists
      await sftp.mkdir(path.dirname(fullPath), true);

      // Upload file
      await sftp.put(localPath, fullPath);
    } finally {
      await sftp.end();
    }
  },

  async download(config, remotePath, localPath) {
    const validated = SFTPSchema.parse(config);
    const sftp = new SftpClient();

    try {
      await sftp.connect(/* ... */);
      const fullPath = path.join(validated.basePath || "", remotePath);
      await sftp.get(fullPath, localPath);
    } finally {
      await sftp.end();
    }
  },

  async list(config, dirPath) {
    const validated = SFTPSchema.parse(config);
    const sftp = new SftpClient();

    try {
      await sftp.connect(/* ... */);
      const fullPath = path.join(validated.basePath || "", dirPath);
      const entries = await sftp.list(fullPath);

      return entries.map((entry) => ({
        name: entry.name,
        path: path.join(dirPath, entry.name),
        size: entry.size,
        modifiedAt: new Date(entry.modifyTime),
        isDirectory: entry.type === "d",
      }));
    } finally {
      await sftp.end();
    }
  },

  async test(config) {
    const validated = SFTPSchema.parse(config);
    const sftp = new SftpClient();

    try {
      await sftp.connect(/* ... */);
      await sftp.list(validated.basePath || "/");
      return { success: true, message: "SFTP connection successful" };
    } catch (error) {
      return { success: false, message: `SFTP error: ${error}` };
    } finally {
      await sftp.end();
    }
  },
};
```

## The `read()` Method

The optional `read()` method is crucial for the Backups page. It allows reading small text files (like `.meta.json`) without downloading to disk, and `readBytes()` does the same for content that is not text, like the sealed index sidecar:

```typescript
async read(config, path, options) {
  // Returns file content as string, null when the file is not there
  return "{ \"jobName\": \"daily-backup\", ... }";
}
```

Both take at most `options.maxBytes`, `SIDECAR_READ_LIMIT` (8 MB) when left out, and fail with `FileTooLargeError` from `common/read-limit.ts` past it. The server of a destination may belong to a customer, so a read stops the transfer at the first byte past the limit rather than at the end of the file: `collectCapped` for a stream, `cappedSink` for a client that writes into one, a size the server announces checked first with `assertReadSize`. A read that fails otherwise answers null. The listing of a destination reads its sidecars a few at a time and leaves one past the limit out with a log line, and the index sidecar is read with `readBytes()` up to `INDEX_MAX_STORED_BYTES`.

A sidecar is read through `readSidecarText` in `common/read-sidecar.ts`. Only an adapter without `read()` falls back to:
1. Download to temp file
2. Read temp file, refused past the same limit
3. Delete temp file

A `read()` that answers null means the file is not there, so it is never tried again as a download, which no limit would bound.

### The answers of an S3 server

The AWS SDK reads the whole body of an answer into memory before it hands anything back: of every error, any status of 300 or more, and of an answer without payload, like that of PutObject, DeleteObject or HeadObject, which it reads only to discard it. The server of an S3 destination may belong to a customer, so `S3ClientFactory.create` adds `limitResponseBodies` from `s3-response-limit.ts` to every client, for every command it sends, those of `@aws-sdk/lib-storage` for a multipart upload included. It reads such a body up to `S3_MAX_RESPONSE_BYTES` (1 MB) before the SDK does, a page of ListObjectsV2 up to `S3_MAX_LISTING_PAGE_BYTES` (16 MB), and fails the request with `S3ResponseTooLargeError` past it, which the SDK does not try again. A successful GetObject is the one answer it leaves alone, since its stream goes to the caller, which bounds it like any other read. The middleware sits in the step `deserialize` at the priority `low`, inside the deserializer and the S3 check of an error inside a 200, so the transfer stops at the first chunk past the bound. Code that talks to S3 gets its client from the factory, and a test of such a bound runs the real `S3Client` with a request handler of its own, like `s3-response-size.test.ts`.

## What a download leaves on the disk

`registerAdapters()` registers every storage adapter through `withCheckedDownloads` in `common/downloaded-file.ts`, so a `download()` into a local path, of the adapter or of one of its sessions, counts only once a regular file lies there, looked at with `lstat`. A link, a folder, a device or nothing at all is removed, a link as the link and never its target, and the download fails with a `DownloadedFileError`, which a directory collection reports as one file it left out. The server of a connection may belong to a customer, and a transfer that recreates what it holds, like rsync with `-a`, would otherwise lay a link to a file of the DBackup server into the temp file that every reader opens next. The readers of a downloaded file open it without following a link as well (`READ_NO_FOLLOW` and `createNoFollowReadStream` in `src/lib/server/no-follow.ts`): the byte source of an archive, the checksums, the download to the browser and through a download link, a downloaded sidecar or index sidecar, the probes of Smart Recovery and of the key recovery, and the decryption and decompression of an older backup. A new adapter needs nothing for this, a new reader of a downloaded file opens it the same way.

An adapter that needs a local file itself, like the test file of `test()` or a file `read()` downloads with a command line tool, writes it into a folder of `withPrivateTempDir` from `src/lib/private-temp-dir.ts`, a new folder under a random name that nobody else can open and that is removed afterwards, never under a name it makes up in the shared temporary folder, where a link someone planted under a name that can be guessed would take the write. One that can do without a file uploads or reads from memory, like FTP.

## A switch added to a saved connection

A new boolean setting whose missing value in a stored config must keep the behaviour from before, while a new connection should get a safer value, goes into `LATER_SWITCHES` of `src/lib/adapters/later-switches.ts`, like `trustServerCertificate` of FTP. `createAdapter` then stores the value of today for a new connection that leaves it out, and the form of a saved connection without it shows what the adapter does with it, so saving an unrelated change never turns it over.

## Streaming Support

For large files, implement streaming methods:

```typescript
createUploadStream(config, remotePath): Writable {
  const validated = S3Schema.parse(config);
  // Return a writable stream that uploads to S3
  return new PassThrough();
}

createDownloadStream(config, remotePath): Readable {
  const validated = S3Schema.parse(config);
  // Return a readable stream from S3
  return response.Body as Readable;
}
```

## Adding a New Storage Adapter

Adding a storage adapter requires changes across multiple layers: backend adapter, schema/definitions, UI integration, and RBAC. Follow **every** step below to avoid missing integration points.

::: info OAuth-Based Cloud Adapters
If your adapter requires browser-based OAuth authorization (like Google Drive, Dropbox, OneDrive), additional steps are needed beyond the standard checklist. See the [OAuth-specific steps](#oauth-specific-additional-steps) section below.
:::

### Step-by-Step Checklist

#### 1. Install dependency

```bash
pnpm add webdav
```

#### 2. Create Zod schema + type in `src/lib/adapters/definitions.ts`

```typescript
export const WebDAVSchema = z.object({
  url: z.string().url("Server URL is required"),
  username: z.string().min(1, "Username is required"),
  password: z.string().optional().describe("Password"),
  pathPrefix: z.string().optional().describe("Remote destination folder"),
});

export type WebDAVConfig = z.infer<typeof WebDAVSchema>;
```

Then add an entry to the `ADAPTER_DEFINITIONS` array:

```typescript
// In ADAPTER_DEFINITIONS:
{ id: "webdav", type: "storage", name: "WebDAV", configSchema: WebDAVSchema },
```

#### 3. Create adapter in `src/lib/adapters/storage/webdav.ts`

Implement the full `StorageAdapter` interface. All six methods are required:

```typescript
import { StorageAdapter, FileInfo } from "@/lib/core/interfaces";
import { WebDAVSchema } from "@/lib/adapters/definitions";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";

const log = logger.child({ adapter: "webdav" });

export const WebDAVAdapter: StorageAdapter = {
  id: "webdav",
  type: "storage",
  name: "WebDAV",
  configSchema: WebDAVSchema,

  async upload(config, localPath, remotePath, onProgress, onLog) { /* ... */ },
  async download(config, remotePath, localPath, onProgress, onLog) { /* ... */ },
  async read(config, remotePath) { /* ... */ },
  async list(config, dir) { /* ... */ },
  async delete(config, remotePath) { /* ... */ },
  async test(config) { /* ... */ },
};
```

::: tip read() method
The `read()` method is used by the Backups page to read `.meta.json` sidecar files, and has to stop at `options.maxBytes`, see [The `read()` Method](#the-read-method). If not implemented, the system falls back to download → read → delete, which is slower.
:::

::: tip test() method
The `test()` method is used for both manual connection tests and automatic health checks (online/offline status). It should perform a write + delete to verify full access.
:::

#### 4. Register adapter in `src/lib/adapters/index.ts`

```typescript
import { WebDAVAdapter } from "./storage/webdav";

// Inside registerAdapters():
registry.register(WebDAVAdapter);
```

#### 5. UI: Form field rendering (`src/components/adapter/form-constants.ts`)

The adapter form renders fields dynamically from the Zod schema and splits them into parts, listed on the left of the dialog. The layout comes from `storage-form-layout.ts`, which reads these arrays:

**Connection part** - Add any new connection-related field keys your schema introduces. Keys a credential profile fills in, like `username` or `accessKeyId`, are hidden automatically:
```typescript
export const STORAGE_CONNECTION_KEYS = [
    'host', 'port',
    'endpoint', 'region',
    'accountId', 'bucket', 'basePath',
    'address', 'domain',             // ← SMB added these
    'user', 'username',
    'password', 'accessKeyId', 'secretAccessKey',
    'privateKey', 'passphrase'
];
```

**Location and Options parts** - Add any new config-related field keys. The keys also listed in `STORAGE_LOCATION_KEYS` go to the **Location** part, the rest and `STORAGE_ADVANCED_KEYS` to **Options**:
```typescript
export const STORAGE_CONFIG_KEYS = [
    'pathPrefix', 'storageClass', 'forcePathStyle',
    'maxProtocol',                    // ← SMB added this
    'options'
];
```

**Placeholders** - Add helpful placeholder values for your adapter's fields:
```typescript
export const PLACEHOLDERS: Record<string, string> = {
    // WebDAV
    "webdav.url": "https://nextcloud.example.com/remote.php/dav/files/user/",
    "webdav.username": "backupuser",
    "webdav.password": "secure-password",
    "webdav.pathPrefix": "backups/server1",
};
```

::: tip
A key your schema introduces that no array names still shows up, in the **Options** part, so a new field is never invisible. List it anyway when it belongs in the Connection or Location part, or when its position matters.
:::

The parts that depend on the role are added by the layout itself: **Speed** holds parallel transfers for a directory source and the parallel upload parts for a destination with `multipartUpload`, and **Behavior** holds the role, the health alerts and, for a destination, the integrity checks.

#### 6. UI: Adapter icon (`src/components/adapter/utils.ts`)

Add a bundled Iconify icon for your adapter. See the [Icon System](/developer-guide/core/icons) guide for full details.

1. Import the icon data (prefer **SVG Logos**, fall back to **Simple Icons** or **Lucide**):

```typescript
import myBrandIcon from "@iconify-icons/logos/my-brand-icon";
```

2. Add it to `ADAPTER_ICON_MAP`:

```typescript
"my-adapter": myBrandIcon,
```

3. If using Simple Icons (monochrome), also add a brand color to `ADAPTER_COLOR_MAP`.

#### 7. UI: Location column (`src/lib/adapters/connection-summary.ts`)

Add a case to `connectionAddress()` so the Location column of the connection table shows where the adapter points:

```typescript
case "webdav":
    return text(config.pathPrefix) || text(config.url) || null;
```

Return a plain string. The table styles it, and `null` shows a dash.

#### 8. RBAC: Permission map (`src/lib/auth/adapter-permissions.ts`)

Every route that tries or reads a connection by its adapter ID looks up the permission in `ADAPTER_PERMISSIONS`. Add your adapter ID there with the permission to see destinations:

```typescript
"your-adapter": PERMISSIONS.DESTINATIONS.READ,
```

`getManagePermissionForAdapter` derives the permission to change it from that entry, which Test connection and the access check need.

::: warning
An adapter missing from the map gets no permission, so Test connection answers `Unsupported adapter` for it.
:::

#### 9. Dockerfile (if CLI tools needed)

If your adapter depends on a system CLI tool (like `smbclient` for SMB), add its package to the `base` stage of the `Dockerfile`:

```dockerfile
    apt-get install -y --no-install-recommends \
    # ... existing packages
    your-package \
```

Then add the program to `PROGRAMS` in `scripts/check-image.js`, with a call that prints its version. The image holds only what DBackup needs, so the build starts every program of that list, and a unit test fails when the code calls one that is missing in it.

#### 10. macOS dev setup script (if CLI tools needed)

Update `scripts/setup-dev-macos.sh` to install the CLI dependency:

```bash
echo "Installing YourTool..."
brew install your-package
```

### Integration Checklist Summary

| # | File | What to do |
| :--- | :--- | :--- |
| 1 | `package.json` | Install npm dependency |
| 2 | `src/lib/adapters/definitions/storage.ts`, `definitions/index.ts` | Zod schema and config type, entry in `ADAPTER_DEFINITIONS` |
| 3 | `src/lib/adapters/storage/<name>.ts` | Full adapter implementation (6 methods) |
| 4 | `src/lib/adapters/index.ts` | Import + `registry.register()` |
| 5 | `src/components/adapter/form-constants.ts` | `STORAGE_CONNECTION_KEYS`, `STORAGE_CONFIG_KEYS`, `STORAGE_LOCATION_KEYS`, `PLACEHOLDERS` |
| 6 | `src/components/adapter/utils.ts` | `ADAPTER_ICON_MAP` + optional `ADAPTER_COLOR_MAP` ([Icon System](/developer-guide/core/icons)) |
| 7 | `src/lib/adapters/connection-summary.ts` | `connectionAddress()` case for the Location column |
| 8 | `src/lib/auth/adapter-permissions.ts` | Add ID to `ADAPTER_PERMISSIONS` |
| 9 | `Dockerfile`, `scripts/check-image.js` | System CLI tools (if needed) |
| 10 | `scripts/setup-dev-macos.sh` | Local dev CLI setup (if needed) |
| 11 | `docs/` | User guide + developer guide |

### OAuth-Specific Additional Steps

If the new adapter requires browser-based OAuth (e.g., Google Drive, Dropbox, OneDrive), these additional steps are needed on top of the standard checklist:

| # | File | What to do |
| :--- | :--- | :--- |
| 13 | `src/services/adapters/cloud-drive-logins.ts` | An entry in `CLOUD_DRIVE_LOGINS`: what a saved login still lacks, the address of the consent page, the exchange of the code for a refresh token, the check of a stored token and which answer says it expired. The provider also goes into `OAuthProvider` in `src/lib/auth/oauth-state.ts` and into `OAUTH_PROVIDER_NAMES` in `src/lib/core/oauth-result.ts` |
| 14 | `src/server/routes/cloud-drives.ts` | The three routes `auth`, `callback` and `validate-token`, each written out with its address and handed to the shared function. They bind the `state` to the person, the tenant and the saved login with `createOAuthState`, a random nonce and never the id of the login itself. `oauthCallbackCaller` takes it back once, within 15 minutes and only from the same person signed in to the same tenant with `credentials:write`, and `saveRefreshToken` keeps the token and writes the audit entry |
| 15 | `src/components/adapter/oauth-authorization.tsx` | An entry in `PROVIDERS` with the drive's name, whose sign-in page opens and the segment of its routes. An adapter whose primary credential is `OAUTH` gets the authorization box and the Location folder field on its own. |
| 16 | `src/components/adapter/cloud-folder-field.tsx` | An entry in `DRIVES` with the provider's name and the body key of its browse route, if it has one. The field opens the shared `FolderPickerDialog` with it. |
| 17 | `src/lib/crypto.ts` | Add OAuth secret fields to `SENSITIVE_KEYS` (e.g., `clientSecret`, `refreshToken`) |
| 18 | `src/services/adapters/cloud-folders.ts` | An entry in `CLOUD_FOLDERS` that lists the folders one level below another (if provider supports folder selection), and its route in `src/server/routes/folders.ts`. It answers with `data.entries` of `{ name, path }`. A drive that keeps its folder by ID, like Google Drive, also answers `trail: true` with the folders from the top down to it. |

**Reference implementations**: See the Google Drive, Dropbox, and OneDrive adapters for complete examples of this pattern:
- Storage adapters: `src/lib/adapters/storage/google-drive.ts`, `src/lib/adapters/storage/dropbox.ts`, `src/lib/adapters/storage/onedrive.ts`
- OAuth: `src/services/adapters/cloud-drive-logins.ts` and the routes in `src/server/routes/cloud-drives.ts`
- OAuth authorization: `src/components/adapter/oauth-authorization.tsx`, one component for all three providers
- Folder browser: `src/components/adapter/cloud-folder-field.tsx`, which lists each drive through its browse API in the shared `FolderPickerDialog`
- Folder browse APIs: `src/services/adapters/cloud-folders.ts` and the routes in `src/server/routes/folders.ts`

## Related Documentation

- [Adapter System](/developer-guide/core/adapters)
- [Database Adapters](/developer-guide/adapters/database)
- [Notification Adapters](/developer-guide/adapters/notification)
