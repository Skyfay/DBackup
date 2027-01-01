import { describe, it, expect, vi, beforeEach } from "vitest";
import { SMBAdapter } from "@/lib/adapters/storage/smb";
import { ListingTooLargeError } from "@/lib/adapters/storage/common/listing-limits";

function rawDirectory(entries: readonly { name: string; type: string; size: number }[]): string {
    return entries.map(({ name, type, size }) => `  ${name} ${type} ${size}  Sun Oct  4 12:34:56 2026`).join("\n");
}

// --- Hoisted mocks ---
const { mockSendFile, mockGetFile, mockList, mockMkdir, mockDeleteFile, mockFsReadFile, mockFsWriteFile, mockFsUnlink, mockFsMkdtemp, mockFsRm, mockFsOpen, mockSambaCtorShouldThrow, mockDir, mockCtorOptions } = vi.hoisted(() => ({
    mockFsMkdtemp: vi.fn(async (prefix: string) => `${prefix}Xy7Q2a`),
    mockFsRm: vi.fn().mockResolvedValue(undefined),
    mockSendFile: vi.fn().mockResolvedValue(undefined),
    mockGetFile: vi.fn().mockResolvedValue(undefined),
    mockList: vi.fn(),
    mockDir: vi.fn().mockResolvedValue(""),
    mockCtorOptions: vi.fn(),
    mockMkdir: vi.fn().mockResolvedValue(undefined),
    mockDeleteFile: vi.fn().mockResolvedValue(undefined),
    mockFsReadFile: vi.fn().mockResolvedValue("smb file content"),
    // The file smbclient wrote for read(), read back through a handle.
    mockFsOpen: vi.fn(async () => ({
        stat: async () => ({ size: 16 }),
        readFile: async () => Buffer.from("smb file content"),
        close: async () => undefined,
    })),
    mockFsWriteFile: vi.fn().mockResolvedValue(undefined),
    mockFsUnlink: vi.fn().mockResolvedValue(undefined),
    mockSambaCtorShouldThrow: { value: false },
}));

// smbclient itself, which every command of samba-client reaches through the adapter's client.
const mockRunSmbclient = vi.hoisted(() => vi.fn(async () => ""));
vi.mock("@/lib/adapters/storage/smb-run", () => ({ runSmbclient: mockRunSmbclient }));

// The real client underneath, so a test can let a call through to the command line it builds.
vi.mock("samba-client", async () => {
    const Actual = (await vi.importActual<{ default: new (options: unknown) => object }>("samba-client")).default;
    class MockSambaClient extends Actual {
        constructor(options: unknown) {
            super(options);
            mockCtorOptions(options);
            if (mockSambaCtorShouldThrow.value) {
                throw new Error("SambaClient constructor failed");
            }
        }
        sendFile = mockSendFile;
        getFile = mockGetFile;
        list = mockList;
        dir = mockDir;
        mkdir = mockMkdir;
        deleteFile = mockDeleteFile;
    }
    return { default: MockSambaClient };
});

vi.mock("fs/promises", () => ({
    default: {
        readFile: mockFsReadFile,
        writeFile: mockFsWriteFile,
        unlink: mockFsUnlink,
        mkdtemp: mockFsMkdtemp,
        rm: mockFsRm,
        open: mockFsOpen,
    },
    readFile: mockFsReadFile,
    writeFile: mockFsWriteFile,
    unlink: mockFsUnlink,
    mkdtemp: mockFsMkdtemp,
    rm: mockFsRm,
}));

vi.mock("@/lib/logging/logger", () => ({
    logger: {
        child: vi.fn().mockReturnValue({
            info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(),
        }),
    },
}));

vi.mock("@/lib/logging/errors", () => ({
    wrapError: vi.fn((e) => e),
}));

// --- Config ---
const config = {
    address: "//192.168.1.100/Backups",
    username: "admin",
    password: "secret",
    domain: "WORKGROUP",
    maxProtocol: "SMB3",
    pathPrefix: "backups",
};

describe("SMBAdapter", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockSambaCtorShouldThrow.value = false;
        mockSendFile.mockResolvedValue(undefined);
        mockGetFile.mockResolvedValue(undefined);
        mockMkdir.mockResolvedValue(undefined);
        mockDeleteFile.mockResolvedValue(undefined);
        mockDir.mockReset().mockResolvedValue("");
        mockList.mockReset().mockResolvedValue([]);
        mockFsReadFile.mockResolvedValue("smb file content");
        mockFsWriteFile.mockResolvedValue(undefined);
        mockFsUnlink.mockResolvedValue(undefined);
    });

    // ===== upload() =====

    describe("upload()", () => {
        it("returns true on successful upload", async () => {
            const result = await SMBAdapter.upload(config, "/tmp/backup.sql", "Job/backup.sql");

            expect(result).toBe(true);
            expect(mockSendFile).toHaveBeenCalled();
        });

        it("creates parent directory before upload", async () => {
            await SMBAdapter.upload(config, "/tmp/backup.sql", "Job/backup.sql");

            expect(mockMkdir).toHaveBeenCalled();
        });

        it("creates every missing folder of a nested path below the folder setting, one after the other", async () => {
            await SMBAdapter.upload(config, "/tmp/backup.tar", "tenants/t-globex/Nightly/backup.tar");

            expect(mockMkdir.mock.calls.map((call) => call[0])).toEqual(["backups/tenants", "backups/tenants/t-globex", "backups/tenants/t-globex/Nightly"]);
            expect(mockSendFile).toHaveBeenCalledWith("/tmp/backup.tar", "backups/tenants/t-globex/Nightly/backup.tar");
        });

        it("goes on when a folder of the path exists already, and makes each folder once in a session", async () => {
            mockMkdir.mockRejectedValueOnce(new Error("NT_STATUS_OBJECT_NAME_COLLISION making remote directory"));
            const session = await SMBAdapter.openSession!(config);

            await expect(session.upload("/tmp/a.tar", "tenants/t-globex/Nightly/a.tar")).resolves.toBe(true);
            await expect(session.upload("/tmp/b.tar", "tenants/t-globex/Weekly/b.tar")).resolves.toBe(true);
            expect(mockMkdir.mock.calls.map((call) => call[0])).toEqual(["backups/tenants", "backups/tenants/t-globex", "backups/tenants/t-globex/Nightly", "backups/tenants/t-globex/Weekly"]);
        });

        it("stops before put when mkdir resolves with access denied and retries the failed folder", async () => {
            mockMkdir.mockResolvedValueOnce("NT_STATUS_ACCESS_DENIED making remote directory");
            const session = await SMBAdapter.openSession!(config);
            const onLog = vi.fn();
            await expect(session.upload("/tmp/a.tar", "Locked/sub/a.tar", undefined, onLog)).resolves.toBe(false);
            expect(mockSendFile).not.toHaveBeenCalled();
            expect(mockMkdir.mock.calls.map(call => call[0])).toEqual(["backups/Locked"]);
            expect(onLog).toHaveBeenCalledWith(expect.stringContaining("NT_STATUS_ACCESS_DENIED"), "error", "storage", expect.anything());
            await expect(session.upload("/tmp/b.tar", "Locked/sub/b.tar")).resolves.toBe(true);
            expect(mockMkdir.mock.calls.map(call => call[0])).toEqual(["backups/Locked", "backups/Locked", "backups/Locked/sub"]);
        });

        it("accepts an existing folder reported in successful command output", async () => {
            mockMkdir.mockResolvedValueOnce("NT_STATUS_OBJECT_NAME_COLLISION making remote directory");
            await expect(SMBAdapter.upload(config, "/tmp/a.tar", "Existing/sub/a.tar")).resolves.toBe(true);
            expect(mockSendFile).toHaveBeenCalled();
        });

        it("does not suppress a rejected non-collision mkdir", async () => {
            mockMkdir.mockRejectedValueOnce(new Error("NT_STATUS_ACCESS_DENIED"));
            await expect(SMBAdapter.upload(config, "/tmp/a.tar", "Locked/sub/a.tar")).resolves.toBe(false);
            expect(mockSendFile).not.toHaveBeenCalled();
        });

        it("returns false when sendFile throws", async () => {
            mockSendFile.mockRejectedValue(new Error("Access denied"));

            const result = await SMBAdapter.upload(config, "/tmp/backup.sql", "Job/backup.sql");

            expect(result).toBe(false);
        });

        it("calls onProgress(100) after successful upload", async () => {
            const onProgress = vi.fn();

            await SMBAdapter.upload(config, "/tmp/backup.sql", "Job/backup.sql", onProgress);

            expect(onProgress).toHaveBeenCalledWith(100);
        });

        it("calls onLog with address info", async () => {
            const onLog = vi.fn();

            await SMBAdapter.upload(config, "/tmp/backup.sql", "Job/backup.sql", undefined, onLog);

            expect(onLog).toHaveBeenCalledWith(expect.stringContaining("192.168.1.100"), "info", "storage");
        });

        it("respects pathPrefix in destination path", async () => {
            await SMBAdapter.upload(config, "/tmp/backup.sql", "Job/backup.sql");

            const destArg = mockSendFile.mock.calls[0][1];
            expect(destArg).toContain("backups");
        });
    });

    // ===== download() =====

    describe("download()", () => {
        it("returns true on successful download", async () => {
            const result = await SMBAdapter.download(config, "Job/backup.sql", "/tmp/out.sql");

            expect(result).toBe(true);
            expect(mockGetFile).toHaveBeenCalled();
        });

        it("returns false when getFile throws", async () => {
            mockGetFile.mockRejectedValue(new Error("File not found"));

            const result = await SMBAdapter.download(config, "Job/missing.sql", "/tmp/out.sql");

            expect(result).toBe(false);
        });
    });

    // ===== read() =====

    describe("read()", () => {
        it("returns file content after temp download", async () => {
            const result = await SMBAdapter.read!(config, "Job/backup.sql.meta.json");

            expect(result).toBe("smb file content");
            expect(mockGetFile).toHaveBeenCalled();
        });

        it("returns null when getFile throws", async () => {
            mockGetFile.mockRejectedValue(new Error("No such file"));

            const result = await SMBAdapter.read!(config, "Job/missing.meta.json");

            expect(result).toBeNull();
        });
    });

    // ===== list() =====

    describe("list()", () => {

        it("preserves numeric and double-space filenames without phantom entries", async () => {
            mockList.mockResolvedValue([]);
            mockDir.mockResolvedValue([
                "  x 1 2                         A        7  Sun Oct  4 12:34:56 2026",
                "  report 5 100  final.txt       AHS       8  Sun Oct  4 12:34:56 2026",
                "  a  double  space  b.tar       An        9  Sun Oct  4 12:34:56 2026",
                "        12345 blocks of size 1024. 999 blocks available",
            ].join("\n"));

            const files = await SMBAdapter.list(config, "");

            expect(files.map(({ name, size, lastModified }) => ({ name, size, lastModified }))).toEqual([
                { name: "x 1 2", size: 7, lastModified: new Date("2026-10-04T12:34:56Z") },
                { name: "report 5 100  final.txt", size: 8, lastModified: new Date("2026-10-04T12:34:56Z") },
                { name: "a  double  space  b.tar", size: 9, lastModified: new Date("2026-10-04T12:34:56Z") },
            ]);
        });

        it("does not recurse into a lowercase device attribute", async () => {
            mockList.mockResolvedValue([]);
            mockDir.mockResolvedValueOnce("  device                        Ad        7  Sun Oct  4 12:34:56 2026");
            const files = await SMBAdapter.list(config, "");
            expect(files.map((file) => file.name)).toEqual(["device"]);
            expect(mockDir).toHaveBeenCalledTimes(1);
        });

        it("returns files and strips the configured prefix", async () => {
            mockDir.mockResolvedValue("  backup.sql A 1024  Sun Oct  4 12:34:56 2026");
            const files = await SMBAdapter.list(config, "Job");
            expect(files).toEqual([{
                name: "backup.sql", path: "Job/backup.sql", size: 1024,
                lastModified: new Date("2026-10-04T12:34:56Z"),
            }]);
            expect(mockDir).toHaveBeenCalledWith("backups/Job/*");
            expect(mockDir).toHaveBeenCalledTimes(1);
            expect(mockList).not.toHaveBeenCalled();
        });

        it("skips dot entries and a disk-space footer", async () => {
            mockDir.mockResolvedValue([
                "  . D 0  Sun Oct  4 12:34:56 2026",
                "  .. D 0  Sun Oct  4 12:34:56 2026",
                "  backup.sql A 512  Sun Oct  4 12:34:56 2026",
                "        12345 blocks of size 1024. 999 blocks available",
            ].join("\n"));
            expect(await SMBAdapter.list(config, "")).toHaveLength(1);
        });

        it("recurses through uppercase directory flags with lowercase modifiers", async () => {
            mockDir
                .mockResolvedValueOnce("  snapshot-run Dn 0  Sat Oct 10 01:20:00 2026")
                .mockResolvedValueOnce("  archive.tar An 8192  Sat Oct 10 01:20:00 2026");
            const files = await SMBAdapter.list(config, "Job");
            expect(files).toHaveLength(1);
            expect(files[0].path).toBe("Job/snapshot-run/archive.tar");
            expect(mockDir).toHaveBeenNthCalledWith(2, "backups/Job/snapshot-run/*");
        });

        it("includes both short and long archive names once", async () => {
            mockDir.mockResolvedValue(
                "  short.index A 100  Sat Oct 10 01:20:00 2026\n" +
                "  Critical_Backups_2026-10-10_01-20-00_full-000.tar A 2580549120  Sat Oct 10 01:20:00 2026\n"
            );
            const files = await SMBAdapter.list(config, "Job");
            expect(files.map((file) => [file.name, file.size])).toEqual([
                ["short.index", 100],
                ["Critical_Backups_2026-10-10_01-20-00_full-000.tar", 2580549120],
            ]);
            expect(mockDir).toHaveBeenCalledTimes(1);
            expect(mockList).not.toHaveBeenCalled();
        });

        it("passes paths with spaces to the library for quoting", async () => {
            await SMBAdapter.list(config, "Team Archives/run 2026");
            expect(mockDir).toHaveBeenCalledWith("backups/Team Archives/run 2026/*");
            expect(mockCtorOptions).not.toHaveBeenCalledWith(expect.objectContaining({ directory: expect.anything() }));
        });

        it("handles Buffer output at the share root", async () => {
            mockDir.mockResolvedValue(Buffer.from("  backup.sql A 7  Sat Oct 10 01:20:00 2026"));
            const files = await SMBAdapter.list({ ...config, pathPrefix: "" }, "");
            expect(files[0].path).toBe("backup.sql");
            expect(mockDir).toHaveBeenCalledWith("*");
        });

        it("throws when root directory listing fails", async () => {
            mockDir.mockRejectedValueOnce(new Error("Access denied"));
            await expect(SMBAdapter.list(config, "")).rejects.toThrow("Access denied");
        });

        it("continues when a subdirectory listing fails", async () => {
            mockDir
                .mockResolvedValueOnce(
                    "  restricted D 0  Sun Oct  4 12:34:56 2026\n" +
                    "  backup.sql A 7  Sun Oct  4 12:34:56 2026"
                )
                .mockRejectedValueOnce(new Error("Access denied"));
            expect((await SMBAdapter.list(config, "")).map((file) => file.name)).toEqual(["backup.sql"]);
        });
    });

    describe("browseDirectories()", () => {
        it("includes hidden directories and distinguishes device flags", async () => {
            mockDir.mockResolvedValue([
                "  . D 0  Sun Oct  4 12:34:56 2026",
                "  .. D 0  Sun Oct  4 12:34:56 2026",
                "  hidden folder DH 0  Sun Oct  4 12:34:56 2026",
                "  no index Dn 0  Sun Oct  4 12:34:56 2026",
                "  device Ad 7  Sun Oct  4 12:34:56 2026",
                "  report AHS 8  Sun Oct  4 12:34:56 2026",
            ].join("\n"));
            const dirs = await SMBAdapter.browseDirectories!(config, "Team Archives");
            expect(dirs).toEqual([
                { name: "hidden folder", path: "Team Archives/hidden folder" },
                { name: "no index", path: "Team Archives/no index" },
            ]);
            expect(mockDir).toHaveBeenCalledWith("backups/Team Archives/*");
            expect(mockList).not.toHaveBeenCalled();
        });

        it("ends an endless tree of folders on the server as it walks, since folders pass the guard too", async () => {
            // A loop of folders on the share, like a junction to a folder above, which the names
            // alone cannot show: every folder holds one more and never a file.
            mockDir.mockResolvedValue(`  ${"loop".repeat(2000)} D 0  Sun Oct  4 12:34:56 2026`);

            await expect(SMBAdapter.list(config, "Job")).rejects.toBeInstanceOf(ListingTooLargeError);
            expect(mockDir.mock.calls.length).toBeLessThanOrEqual(5);
        });
    });

    // ===== list() of a subfolder that is not there yet =====

    describe("list() of a subfolder nothing was written to yet", () => {
        /** How samba-client rejects: the error of execa, with what smbclient printed beside the command. */
        function smbclientFailure(printed: string, command = 'smbclient -U admin -c dir "backups\\tenants\\t1\\*"') {
            const output = `${printed}\n`;
            return Object.assign(new Error(`Command failed with exit code 1: ${command}\n${output}`), {
                exitCode: 1,
                stdout: output,
                stderr: "",
                all: output,
            });
        }

        it.each([
            ["the folder itself is missing", "NT_STATUS_OBJECT_NAME_NOT_FOUND listing \\backups\\tenants\\t1\\*"],
            ["a folder above it is missing", "NT_STATUS_OBJECT_PATH_NOT_FOUND listing \\backups\\tenants\\t1\\*"],
            ["the pattern matches nothing", "NT_STATUS_NO_SUCH_FILE listing \\backups\\tenants\\t1\\*"],
        ])("lists it as empty when %s", async (_case, printed) => {
            mockDir.mockRejectedValue(smbclientFailure(printed));

            await expect(SMBAdapter.list(config, "tenants/t1")).resolves.toEqual([]);
            expect(mockDir).toHaveBeenCalledWith("backups/tenants/t1/*");
        });

        it.each([
            ["a refused login", "session setup failed: NT_STATUS_LOGON_FAILURE"],
            ["a refused folder", "NT_STATUS_ACCESS_DENIED listing \\backups\\tenants\\t1\\*"],
            ["an unreachable server", "do_connect: Connection to 192.168.1.100 failed (Error NT_STATUS_HOST_UNREACHABLE)"],
        ])("still fails on %s", async (_case, printed) => {
            mockDir.mockRejectedValue(smbclientFailure(printed));

            await expect(SMBAdapter.list(config, "tenants/t1")).rejects.toThrow(printed);
        });

        it("reads the status from the output of smbclient, not from a path in its command", async () => {
            mockDir.mockRejectedValue(smbclientFailure(
                "NT_STATUS_ACCESS_DENIED listing \\backups\\NT_STATUS_NO_SUCH_FILE\\*",
                'smbclient -U admin -c dir "backups\\NT_STATUS_OBJECT_NAME_NOT_FOUND\\*"',
            ));

            await expect(SMBAdapter.list(config, "NT_STATUS_OBJECT_NAME_NOT_FOUND")).rejects.toThrow("NT_STATUS_ACCESS_DENIED");
        });

        it("still fails a missing root, so the storage numbers keep their last values", async () => {
            mockDir.mockRejectedValue(smbclientFailure("NT_STATUS_OBJECT_NAME_NOT_FOUND listing \\backups\\*"));

            await expect(SMBAdapter.list(config, "")).rejects.toThrow("NT_STATUS_OBJECT_NAME_NOT_FOUND");
        });
    });

    // ===== delete() =====

    describe("delete()", () => {
        it("returns true on successful delete", async () => {
            const result = await SMBAdapter.delete(config, "Job/backup.sql");

            expect(result).toBe(true);
        });

        it("returns false when deleteFile throws", async () => {
            mockDeleteFile.mockRejectedValue(new Error("Permission denied"));

            const result = await SMBAdapter.delete(config, "Job/backup.sql");

            expect(result).toBe(false);
        });
    });

    // ===== test() =====

    describe("test()", () => {
        it("returns success when write+delete succeed", async () => {
            const result = await SMBAdapter.test!(config);

            expect(result.success).toBe(true);
            expect(result.message).toContain("successful");
        });

        it("writes its test file into a new folder of its own, never under a name in the shared temp folder, and removes the folder", async () => {
            const result = await SMBAdapter.test!(config);

            expect(result.success).toBe(true);
            const folder = await mockFsMkdtemp.mock.results[0].value;
            expect(mockFsMkdtemp.mock.calls[0][0]).toMatch(/smb-test-$/);
            const [file, , options] = mockFsWriteFile.mock.calls[0];
            expect(String(file).startsWith(`${folder}/`)).toBe(true);
            expect(options).toEqual(expect.objectContaining({ flag: "wx" }));
            expect(mockSendFile).toHaveBeenCalledWith(file, expect.any(String));
            expect(mockFsRm).toHaveBeenCalledWith(folder, expect.objectContaining({ recursive: true }));
        });

        it("runs no smbclient for an address the local network check would read otherwise", async () => {
            for (const address of ["//10.0.0.9#20/share", "//ncacn_ip_tcp:10.0.0.9[135]/share", "//[fd00::9]/share"]) {
                const result = await SMBAdapter.test!({ ...config, address });

                expect(result.success, address).toBe(false);
            }
            expect(mockSendFile).not.toHaveBeenCalled();
        });

        it("runs no smbclient for an address of another form than //server/share", async () => {
            for (const address of ["-L 10.0.0.9", "fileserver/share"]) {
                const result = await SMBAdapter.test!({ ...config, address });

                expect(result.success, address).toBe(false);
                expect(result.message, address).toContain("//server/share");
            }
            expect(mockSendFile).not.toHaveBeenCalled();
        });

        it("returns failure when sendFile throws", async () => {
            mockSendFile.mockRejectedValue(new Error("ECONNREFUSED"));

            const result = await SMBAdapter.test!(config);

            expect(result.success).toBe(false);
            expect(result.message).toContain("ECONNREFUSED");
        });

        it("attempts remote cleanup when sendFile throws (partial upload guard)", async () => {
            // Simulate: file was created on the SMB share but sendFile threw before
            // the client received the final ACK (e.g. network hiccup mid-transfer).
            mockSendFile.mockRejectedValue(new Error("connection reset"));

            await SMBAdapter.test!(config);

            // deleteFile must be called in the finally block even though sendFile threw,
            // so orphaned .connection-test-* files cannot accumulate on the share.
            expect(mockDeleteFile).toHaveBeenCalled();
        });

        it("does not leave orphaned files when deleteFile throws after successful upload", async () => {
            // sendFile succeeds, deleteFile fails on first attempt (server-side error),
            // but the finally block retries it unconditionally.
            mockDeleteFile.mockRejectedValueOnce(new Error("NT_STATUS_SHARING_VIOLATION"));

            const result = await SMBAdapter.test!(config);

            expect(result.success).toBe(false);
            // finally block must have retried deleteFile after the explicit call failed
            expect(mockDeleteFile).toHaveBeenCalledTimes(2);
        });
    });

    // ===== resolvePath without pathPrefix =====

    describe("upload() without pathPrefix", () => {
        it("uses relativePath directly when no pathPrefix is set", async () => {
            const noPrefix = { ...config, pathPrefix: undefined };
            const result = await SMBAdapter.upload(noPrefix, "/tmp/backup.sql", "backup.sql");

            expect(result).toBe(true);
            const destArg = mockSendFile.mock.calls[0][1];
            // no prefix - path should just be the relativePath
            expect(destArg).not.toContain("backups/");
        });
    });

    // ===== test() mkdir catch branch =====

    describe("test() mkdir resilience", () => {
        it("succeeds even when mkdir throws (directory already exists)", async () => {
            mockMkdir.mockRejectedValue(new Error("NT_STATUS_OBJECT_NAME_COLLISION"));

            const result = await SMBAdapter.test!(config);

            expect(result.success).toBe(true);
        });
    });

    // ====================================================================
    // list() outer catch - when SambaClient constructor throws (lines 180-181)
    // ====================================================================
    describe("list() outer catch when SambaClient constructor throws", () => {
        it("throws when SambaClient constructor fails", async () => {
            mockSambaCtorShouldThrow.value = true;

            await expect(SMBAdapter.list(config, "Job")).rejects.toThrow("SambaClient constructor failed");
        });
    });
});

/**
 * smbclient takes its commands through `-c` as one line, split at every semicolon whatever the quotes
 * say, and samba-client puts each path into double quotes without escaping it. A name with a
 * semicolon, a double quote or a control character would end the command and run another, like a
 * `put` of the database of DBackup to the share. Such a path never reaches smbclient, and a listing
 * leaves such an entry out.
 */
describe("names smbclient would read as part of its command", () => {
    const BREAKERS = [
        ["a semicolon", "Job/x;put /app/data/dbackup.db loot"],
        ["a double quote", "Job/x\" \"/etc/cron.d/dbackup"],
        ["a line break", "Job/x\nput /app/data/dbackup.db loot"],
        ["a carriage return", "Job/x\r.tar"],
        ["a NUL", "Job/x\u0000.tar"],
        ["a DEL", "Job/x\u007f.tar"],
    ] as const;
    const REFUSED = "smbclient reads as part of its command";

    beforeEach(() => {
        vi.clearAllMocks();
        mockSambaCtorShouldThrow.value = false;
        mockSendFile.mockResolvedValue(undefined);
        mockGetFile.mockResolvedValue(undefined);
        mockMkdir.mockResolvedValue(undefined);
        mockDeleteFile.mockResolvedValue(undefined);
        mockList.mockResolvedValue([]);
    });

    it.each(BREAKERS)("refuses every command on a path with %s", async (_case, remotePath) => {
        await expect(SMBAdapter.upload(config, "/tmp/backup.tar", remotePath)).resolves.toBe(false);
        await expect(SMBAdapter.download(config, remotePath, "/tmp/out.tar")).resolves.toBe(false);
        await expect(SMBAdapter.read!(config, remotePath)).resolves.toBeNull();
        await expect(SMBAdapter.delete(config, remotePath)).resolves.toBe(false);
        await expect(SMBAdapter.list(config, remotePath)).rejects.toThrow(REFUSED);
        await expect(SMBAdapter.browseDirectories!(config, remotePath)).rejects.toThrow(REFUSED);

        for (const call of [mockSendFile, mockGetFile, mockDeleteFile, mockMkdir, mockList, mockDir]) expect(call).not.toHaveBeenCalled();
    });

    it.each(BREAKERS)("refuses a folder setting with %s", async (_case, pathPrefix) => {
        const bad = { ...config, pathPrefix };

        await expect(SMBAdapter.upload(bad, "/tmp/backup.tar", "Job/backup.tar")).resolves.toBe(false);
        const ping = await SMBAdapter.ping!(bad);
        expect(ping.success).toBe(false);
        expect(ping.message).toContain(REFUSED);
        const test = await SMBAdapter.test!(bad);
        expect(test.success).toBe(false);
        expect(test.message).toContain(REFUSED);

        for (const call of [mockSendFile, mockMkdir, mockList, mockDeleteFile]) expect(call).not.toHaveBeenCalled();
    });

    it("refuses a local file whose name goes into the command", async () => {
        await expect(SMBAdapter.upload(config, "/tmp/x;put y z.tar", "Job/backup.tar")).resolves.toBe(false);
        await expect(SMBAdapter.download(config, "Job/backup.tar", "/tmp/out\" \"x.tar")).resolves.toBe(false);

        expect(mockSendFile).not.toHaveBeenCalled();
        expect(mockGetFile).not.toHaveBeenCalled();
    });

    it("leaves out entries of a listing whose names no later command can carry, and never lists into them", async () => {
        mockDir.mockResolvedValueOnce(rawDirectory([
            { name: "Nightly;put x y", type: "D", size: 0 },
            { name: "a\"b.tar", type: "A", size: 1 },
            { name: "line\nbreak.tar", type: "A", size: 1 },
            { name: "a;b.tar", type: "A", size: 1 },
            { name: "ok.tar", type: "A", size: 1 },
        ]));

        const files = await SMBAdapter.list(config, "Job");

        expect(files.map((file) => file.path)).toEqual(["Job/ok.tar"]);
        expect(mockDir).toHaveBeenCalledTimes(1);
    });

    it("offers no folder in the browser whose name no later command can carry", async () => {
        mockDir.mockResolvedValueOnce(rawDirectory([
            { name: "x;put y z", type: "D", size: 0 },
            { name: "x\"y", type: "D", size: 0 },
            { name: "Nightly", type: "D", size: 0 },
        ]));

        await expect(SMBAdapter.browseDirectories!(config, "")).resolves.toEqual([{ name: "Nightly", path: "Nightly" }]);
    });

    it("hands smbclient one command per call, each path in one pair of quotes, and nothing for a name that would break it", async () => {
        type Library = { prototype: Record<string, (...args: unknown[]) => unknown> };
        const Actual = (await vi.importActual<{ default: Library }>("samba-client")).default;
        const argvs: string[][] = [];
        const passwords: (string | undefined)[] = [];
        mockRunSmbclient.mockImplementation((async (argv: string[], options: { password?: string }) => {
            argvs.push(argv);
            passwords.push(options.password);
            return "";
        }) as never);
        const throughLibrary = [[mockSendFile, "sendFile"], [mockGetFile, "getFile"], [mockMkdir, "mkdir"], [mockDeleteFile, "deleteFile"], [mockList, "list"], [mockDir, "dir"]] as const;
        for (const [mock, method] of throughLibrary) {
            mock.mockImplementation(function (this: object, ...args: unknown[]) {
                return Actual.prototype[method].apply(this, args);
            });
        }

        try {
            for (const [, name] of BREAKERS) {
                await SMBAdapter.upload(config, "/tmp/backup.tar", name);
                await SMBAdapter.download(config, name, "/tmp/out.tar");
                await SMBAdapter.delete(config, name);
                await SMBAdapter.list(config, name).catch(() => undefined);
                await SMBAdapter.ping!({ ...config, pathPrefix: name });
            }
            expect(argvs).toEqual([]);

            await expect(SMBAdapter.upload(config, "/tmp/backup.tar", "Nightly/backup.tar")).resolves.toBe(true);
            await expect(SMBAdapter.download(config, "Nightly/backup.tar", "/tmp/out.tar")).resolves.toBe(true);
            await expect(SMBAdapter.delete(config, "Nightly/backup.tar")).resolves.toBe(true);
            await expect(SMBAdapter.list(config, "Nightly")).resolves.toEqual([]);

            const commands = argvs.map((argv) => argv[argv.indexOf("-c") + 1]);
            expect(commands).toEqual([
                "mkdir \"backups\\Nightly\"",
                "put \"backup.tar\" \"backups\\Nightly\\backup.tar\"",
                "get \"backups\\Nightly\\backup.tar\" \"/tmp/out.tar\"",
                "del \"backups\\Nightly\\backup.tar\"",
                "dir \"backups\\Nightly\\*\"",
            ]);
            for (const argv of argvs) {
                expect(argv.filter((arg) => arg === "-c")).toHaveLength(1);
                expect(argv).toContain(config.address);
                // DNS alone, never a NetBIOS broadcast into the local network the check of a tenant cannot see.
                expect(argv).toContain("--option=name resolve order=host");
                // The password goes into the environment of smbclient, never into argv, where the process table shows it.
                expect(argv).not.toContain(config.password);
                expect(argv).not.toContain("--password");
                expect(argv).not.toContain("-N");
            }
            expect(passwords.every((password) => password === config.password)).toBe(true);
        } finally {
            mockRunSmbclient.mockReset();
            for (const [mock] of throughLibrary) mock.mockReset();
        }
    });
});

describe("names of a listing that are no plain name of their folder", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockSambaCtorShouldThrow.value = false;
    });

    it("leaves out names with a separator or of dots alone, and never lists into them", async () => {
        // A server answers `dir` with whatever it likes, and such a name would name a file
        // outside the folder of the source once the collection joins it on.
        mockDir.mockResolvedValueOnce(rawDirectory([
            { name: "..\\..\\etc", type: "D", size: 0 },
            { name: "../escape.tar", type: "A", size: 1 },
            { name: "a\\b.tar", type: "A", size: 1 },
            { name: "...", type: "D", size: 0 },
            { name: "...", type: "A", size: 1 },
            { name: "ok.tar", type: "A", size: 1 },
            { name: "..ok.tar", type: "A", size: 1 },
        ]));

        const files = await SMBAdapter.list(config, "Job");

        expect(files.map((file) => file.path)).toEqual(["Job/ok.tar", "Job/..ok.tar"]);
        expect(mockDir).toHaveBeenCalledTimes(1);
    });
});

describe("a % in the user name or the domain", () => {
    // smbclient and rpcclient read `-U user%secret` as the password, which wins over the one
    // DBackup hands over in PASSWD, checked against Samba 4.22 with the share of the dev lab.
    beforeEach(() => {
        vi.clearAllMocks();
        mockSambaCtorShouldThrow.value = false;
        mockList.mockResolvedValue([]);
    });

    it.each([
        ["the user name", { username: "admin%guess" }],
        ["the domain", { domain: "WORKGROUP%guess" }],
    ])("refuses %s before smbclient runs", async (_case, login) => {
        const bad = { ...config, ...login };

        await expect(SMBAdapter.upload(bad, "/tmp/backup.tar", "Job/backup.tar")).rejects.toThrow("cannot hold a %");
        await expect(SMBAdapter.download(bad, "Job/backup.tar", "/tmp/out.tar")).resolves.toBe(false);
        await expect(SMBAdapter.list(bad, "Job")).rejects.toThrow("cannot hold a %");
        const test = await SMBAdapter.test!(bad);
        expect(test.success).toBe(false);
        expect(test.message).toContain("cannot hold a %");

        for (const call of [mockSendFile, mockGetFile, mockList, mockMkdir]) expect(call).not.toHaveBeenCalled();
        expect(mockRunSmbclient).not.toHaveBeenCalled();
    });

    it("is refused by the schema of the connection", async () => {
        const { SMBSchema } = await import("@/lib/adapters/definitions");
        expect(SMBSchema.safeParse({ ...config, username: "admin%x" }).success).toBe(false);
        expect(SMBSchema.safeParse({ ...config, domain: "WG%x" }).success).toBe(false);
        expect(SMBSchema.safeParse(config).success).toBe(true);
    });
});
