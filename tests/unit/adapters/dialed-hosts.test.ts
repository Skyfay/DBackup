// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ADAPTER_DEFINITIONS } from "@/lib/adapters/definitions";
import { DIALED_HOSTS, HostFormatError, dialedHosts, hostOf, hostsIn, sqlServerHost, urlHost } from "@/lib/adapters/dialed-hosts";
import { registry } from "@/lib/core/registry";
import { registerAdapters } from "@/lib/adapters";

registerAdapters();

describe("the hosts DBackup dials for a connection", () => {
    it("has an entry for every adapter, so a new one is never left unchecked", () => {
        const ids = new Set([...ADAPTER_DEFINITIONS.map((definition) => definition.id), ...registry.getAll().map((adapter) => adapter.id)]);
        const missing = [...ids].filter((id) => !Object.hasOwn(DIALED_HOSTS, id));
        expect(missing, "Add these adapters to DIALED_HOSTS in src/lib/adapters/dialed-hosts.ts").toEqual([]);
    });

    it("dials the host of a database in direct mode and the SSH host alone in SSH mode", () => {
        for (const adapterId of ["mysql", "mariadb", "postgres", "mongodb", "firebird", "redis", "valkey"]) {
            expect(dialedHosts(adapterId, { host: "10.0.0.5", port: 5432 }), adapterId).toEqual(["10.0.0.5"]);
            expect(dialedHosts(adapterId, { host: "127.0.0.1", connectionMode: "ssh", sshHost: "jump.example.com" }), adapterId).toEqual(["jump.example.com"]);
        }
        expect(dialedHosts("azure-sql", { host: "acme.database.windows.net" })).toEqual(["acme.database.windows.net"]);
    });

    it("dials every host of a field that lists several", () => {
        expect(dialedHosts("postgres", { host: "db1.internal,db2.internal" })).toEqual(["db1.internal", "db2.internal"]);
        expect(dialedHosts("redis", { mode: "sentinel", host: "cache", sentinelNodes: "10.0.0.1:26379, [fd00::2]:26379" })).toEqual(["cache", "10.0.0.1", "fd00::2"]);
        expect(dialedHosts("redis", { mode: "standalone", host: "cache", sentinelNodes: "10.0.0.1:26379" })).toEqual(["cache"]);
        expect(dialedHosts("mongodb", { host: "db", uri: "mongodb://user:pw@10.0.0.1:27017,10.0.0.2/app?tls=true" })).toEqual(["db", "10.0.0.1", "10.0.0.2"]);
    });

    it("dials SQLite only over SSH, where its SSH host sits in host", () => {
        expect(dialedHosts("sqlite", { mode: "local", path: "/data/app.db" })).toEqual([]);
        expect(dialedHosts("sqlite", { mode: "ssh", host: "files.example.com", path: "/srv/app.db" })).toEqual(["files.example.com"]);
    });

    it("dials SQL Server through its SSH host, which falls back to the database host, and both for the older file transfer", () => {
        expect(dialedHosts("mssql", { host: "sql.internal", connectionMode: "ssh", sshHost: "jump" })).toEqual(["jump"]);
        expect(dialedHosts("mssql", { host: "sql.internal", connectionMode: "ssh" })).toEqual(["sql.internal"]);
        expect(dialedHosts("mssql", { host: "sql.internal", fileTransferMode: "ssh", sshUsername: "backup", sshHost: "files" })).toEqual(["sql.internal", "files"]);
        expect(dialedHosts("mssql", { host: "sql.internal", fileTransferMode: "local" })).toEqual(["sql.internal"]);
    });

    it("dials Docker only over SSH, its socket is the server's own", () => {
        expect(dialedHosts("docker-volume", { socketPath: "/var/run/docker.sock" })).toEqual([]);
        expect(dialedHosts("docker-volume", { connectionMode: "ssh", sshHost: "docker.example.com" })).toEqual(["docker.example.com"]);
    });

    it("dials the server of every network storage", () => {
        expect(dialedHosts("sftp", { host: "nas.internal", port: 22 })).toEqual(["nas.internal"]);
        expect(dialedHosts("ftp", { host: "192.168.1.5" })).toEqual(["192.168.1.5"]);
        expect(dialedHosts("rsync", { host: "backup.example.com" })).toEqual(["backup.example.com"]);
        expect(dialedHosts("smb", { address: "//fileserver/backups/sub" })).toEqual(["fileserver"]);
        expect(dialedHosts("smb", { address: "\\\\10.0.0.9\\share" })).toEqual(["10.0.0.9"]);
        expect(dialedHosts("webdav", { url: "https://cloud.example.com/remote.php/dav/files/me/" })).toEqual(["cloud.example.com"]);
        expect(dialedHosts("webdav", { url: "http://[fd00::1]:8080/dav" })).toEqual(["fd00::1"]);
    });

    it("dials an S3 endpoint and the host of the bucket on it, unless the bucket goes in the path", () => {
        expect(dialedHosts("s3-generic", { endpoint: "https://s3.example.com", bucket: "backups" })).toEqual(["s3.example.com", "backups.s3.example.com"]);
        expect(dialedHosts("s3-generic", { endpoint: "http://10.0.0.7:9000", bucket: "backups", forcePathStyle: true })).toEqual(["10.0.0.7"]);
        expect(dialedHosts("s3-generic", { endpoint: "minio.internal:9000", bucket: "Backups_2026", forcePathStyle: false })).toEqual(["minio.internal"]);
        expect(dialedHosts("s3-r2", { accountId: "abc123", bucket: "vault" })).toEqual(["abc123.r2.cloudflarestorage.com", "vault.abc123.r2.cloudflarestorage.com"]);
        expect(dialedHosts("s3-hetzner", { region: "fsn1", bucket: "vault" })).toEqual(["fsn1.your-objectstorage.com", "vault.fsn1.your-objectstorage.com"]);
    });

    it("sees through an account id or a region that would put another host into the endpoint", () => {
        expect(dialedHosts("s3-r2", { accountId: "10.0.0.5/x?", bucket: "b" })[0]).toBe("10.0.0.5");
        expect(dialedHosts("s3-hetzner", { region: "10.0.0.5#", bucket: "b" })[0]).toBe("10.0.0.5");
    });

    it("dials nothing for fixed public endpoints and for what reaches the server itself", () => {
        for (const adapterId of ["s3-aws", "google-drive", "dropbox", "onedrive", "telegram", "twilio-sms", "pushover", "local-filesystem"]) {
            expect(dialedHosts(adapterId, { host: "10.0.0.5", url: "http://10.0.0.5", endpoint: "http://10.0.0.5" }), adapterId).toEqual([]);
        }
    });

    it("dials every URL or host a person types into a channel", () => {
        for (const adapterId of ["discord", "slack", "teams", "generic-webhook"]) {
            expect(dialedHosts(adapterId, { webhookUrl: "http://192.168.0.10/hook" }), adapterId).toEqual(["192.168.0.10"]);
        }
        expect(dialedHosts("gotify", { serverUrl: "http://gotify.lan" })).toEqual(["gotify.lan"]);
        expect(dialedHosts("ntfy", { serverUrl: "https://ntfy.sh", topic: "t" })).toEqual(["ntfy.sh"]);
        expect(dialedHosts("email", { host: "smtp.internal", port: 587 })).toEqual(["smtp.internal"]);
    });

    it("dials the SSH host or the host of an id without an entry, like an SSH test that names no adapter", () => {
        expect(dialedHosts("ssh", { connectionMode: "ssh", sshHost: "10.0.0.3" })).toEqual(["10.0.0.3"]);
        expect(dialedHosts("future-adapter", { host: "10.0.0.4" })).toEqual(["10.0.0.4"]);
    });
});

describe("a host as a field names it", () => {
    it("reads a name, an address, a port, brackets and a URL, and leaves a socket path out", () => {
        expect(hostOf("db.internal")).toBe("db.internal");
        expect(hostOf(" db.internal:5432 ")).toBe("db.internal");
        expect(hostOf("fd00::5")).toBe("fd00::5");
        expect(hostOf("[fd00::5]:5432")).toBe("fd00::5");
        expect(hostOf("tcp://10.0.0.1:2375")).toBe("10.0.0.1");
        expect(hostOf("/var/run/postgresql")).toBeNull();
        expect(hostOf("")).toBeNull();
        expect(hostOf(undefined)).toBeNull();
        expect(hostsIn("a, b,,c:1")).toEqual(["a", "b", "c"]);
    });

    it("reads the host of a URL with or without its scheme", () => {
        expect(urlHost("https://hooks.slack.com/services/x")).toBe("hooks.slack.com");
        expect(urlHost("s3.example.com")).toBe("s3.example.com");
        expect(urlHost("http://2130706433/")).toBe("127.0.0.1");
        expect(urlHost("")).toBeNull();
        expect(urlHost(42)).toBeNull();
    });
});

describe("each host field read as its client reads it", () => {
    it("keeps what a plain host, a host with a port and an IPv6 host dialed before", () => {
        const before: [string, Record<string, unknown>, string[]][] = [
            ["mysql", { host: "db.example.com", port: 3306 }, ["db.example.com"]],
            ["mariadb", { host: "10.0.0.5:3307" }, ["10.0.0.5"]],
            ["postgres", { host: "fd00::5" }, ["fd00::5"]],
            ["postgres", { host: "[fd00::5]:5432" }, ["fd00::5"]],
            ["mongodb", { host: "mongo.example.com", port: 27017 }, ["mongo.example.com"]],
            ["mongodb", { host: "[fd00::5]:27018" }, ["fd00::5"]],
            ["mssql", { host: "sql.example.com", port: 1433 }, ["sql.example.com"]],
            ["azure-sql", { host: "acme.database.windows.net" }, ["acme.database.windows.net"]],
            ["firebird", { host: "fb.example.com", port: 3050 }, ["fb.example.com"]],
            ["rsync", { host: "backup.example.com" }, ["backup.example.com"]],
            ["smb", { address: "//fileserver/backups" }, ["fileserver"]],
            ["discord", { webhookUrl: "https://discord.com/api/webhooks/1/x" }, ["discord.com"]],
        ];
        for (const [adapterId, config, hosts] of before) expect(dialedHosts(adapterId, config), `${adapterId} ${JSON.stringify(config)}`).toEqual(hosts);
    });

    it("dials 127.0.0.1 for an empty host of MySQL, MariaDB, PostgreSQL, MongoDB and Firebird, the fallback of their clients", () => {
        for (const adapterId of ["mysql", "mariadb", "postgres", "mongodb", "firebird"]) {
            expect(dialedHosts(adapterId, { host: "" }), adapterId).toEqual(["127.0.0.1"]);
            expect(dialedHosts(adapterId, {}), adapterId).toEqual(["127.0.0.1"]);
            expect(dialedHosts(adapterId, { host: "   " }), adapterId).toEqual(["127.0.0.1"]);
        }
        // Over SSH the fallback is the database server itself, reached from the SSH host.
        expect(dialedHosts("postgres", { host: "", connectionMode: "ssh", sshHost: "jump.example.com" })).toEqual(["jump.example.com"]);
    });

    describe("MongoDB, by the parser of its tools", () => {
        it("leaves out the user info before @ and the path or query after the host", () => {
            expect(dialedHosts("mongodb", { host: "admin:secret@10.0.0.5:27017" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("mongodb", { host: "evil.example.com@10.0.0.5" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("mongodb", { host: "mongodb://u:p@10.0.0.5:27017/app?authSource=admin" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("mongodb", { host: "10.0.0.5/shop" })).toEqual(["10.0.0.5"]);
        });

        it("dials every host of a seed list and only the name of an SRV record", () => {
            expect(dialedHosts("mongodb", { host: "a.example.com:27017, 10.0.0.6:27018" })).toEqual(["a.example.com", "10.0.0.6"]);
            expect(dialedHosts("mongodb", { host: "mongodb+srv://cluster.example.com" })).toEqual(["cluster.example.com"]);
            expect(dialedHosts("mongodb", { host: "cluster0.ab12c.mongodb.net" })).toEqual(["cluster0.ab12c.mongodb.net"]);
        });

        it("falls back to 127.0.0.1 when nothing of the host is left", () => {
            expect(dialedHosts("mongodb", { host: "/tmp/mongodb-27017.sock" })).toEqual(["127.0.0.1"]);
            expect(dialedHosts("mongodb", { host: "user@" })).toEqual(["127.0.0.1"]);
            expect(dialedHosts("mongodb", { host: "mongodb://" })).toEqual(["127.0.0.1"]);
        });

        it("reads the user info of an older URI at the first and at the last @", () => {
            expect(dialedHosts("mongodb", { host: "db.example.com", uri: "mongodb://u:p@x@10.0.0.9:27017/" })).toEqual(["db.example.com", "x", "10.0.0.9"]);
        });
    });

    describe("SQL Server and Azure SQL, by the host part of a server name", () => {
        it("counts a named instance by its host", () => {
            expect(dialedHosts("mssql", { host: "10.0.0.5\\SQLEXPRESS" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("azure-sql", { host: "sql.example.com\\INST" })).toEqual(["sql.example.com"]);
        });

        it("counts Azure forms with a protocol and a port by their host", () => {
            expect(dialedHosts("azure-sql", { host: "tcp:acme.database.windows.net,1433" })).toEqual(["acme.database.windows.net"]);
            expect(dialedHosts("mssql", { host: "tcp:10.0.0.5,1433" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("mssql", { host: "10.0.0.5,1433" })).toEqual(["10.0.0.5"]);
        });

        it("counts the server itself for . and (local)", () => {
            expect(sqlServerHost(".")).toBe("127.0.0.1");
            expect(sqlServerHost("(local)\\SQLEXPRESS")).toBe("127.0.0.1");
        });

        it("keeps the SSH host of a tunnel, and the host part when the SSH host falls back to the database host", () => {
            expect(dialedHosts("mssql", { host: "sql\\INST", connectionMode: "ssh", sshHost: "jump" })).toEqual(["jump"]);
            expect(dialedHosts("mssql", { host: "10.0.0.5\\INST", connectionMode: "ssh" })).toContain("10.0.0.5");
        });
    });

    describe("Firebird, by the host of host/port", () => {
        it("counts host/port and [ipv6]/port by the host", () => {
            expect(dialedHosts("firebird", { host: "10.0.0.5/3051" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("firebird", { host: "[fd00::5]/3051" })).toEqual(["fd00::5"]);
            expect(dialedHosts("firebird", { host: "[fd00::5]" })).toEqual(["fd00::5"]);
            expect(dialedHosts("firebird", { host: "fb.example.com/gds_db" })).toEqual(["fb.example.com"]);
        });

        it("counts a bare IPv6 address as Firebird reads it and as typed, and an inet URL by its host", () => {
            expect(dialedHosts("firebird", { host: "fd00::5" })).toEqual(["fd00", "fd00::5"]);
            expect(dialedHosts("firebird", { host: "inet://10.0.0.5:3050/" })).toEqual(["10.0.0.5"]);
        });
    });

    describe("PostgreSQL, every entry of a libpq host list", () => {
        it("dials every network entry and leaves sockets to the host-local check", () => {
            expect(dialedHosts("postgres", { host: "db1.example.com, 10.0.0.6" })).toEqual(["db1.example.com", "10.0.0.6"]);
            expect(dialedHosts("postgres", { host: "db1.example.com,/var/run/postgresql,@pg" })).toEqual(["db1.example.com"]);
        });
    });

    describe("rsync, by the part after the last @", () => {
        it("counts what rsync and OpenSSH dial for user@host", () => {
            expect(dialedHosts("rsync", { host: "someone@10.0.0.5" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("rsync", { host: "a@b@nas.internal" })).toEqual(["nas.internal"]);
            expect(dialedHosts("rsync", { host: "10.0.0.5:22" })).toEqual(["10.0.0.5"]);
            expect(dialedHosts("rsync", { host: "[fd00::5]" })).toEqual(["fd00::5"]);
            expect(dialedHosts("rsync", { host: "fd00::5" })).toEqual(["fd00::5", "fd00"]);
        });
    });

    describe("SMB, only //host/share or \\\\host\\share", () => {
        it("reads both forms and an IPv6 server", () => {
            expect(dialedHosts("smb", { address: "//fileserver/backups/sub" })).toEqual(["fileserver"]);
            expect(dialedHosts("smb", { address: "\\\\10.0.0.9\\share" })).toEqual(["10.0.0.9"]);
            expect(dialedHosts("smb", { address: "//fd00::9/share" })).toEqual(["fd00::9"]);
            expect(dialedHosts("smb", { address: "//fe80::9%eth0/share" })).toEqual(["fe80::9%eth0"]);
            expect(dialedHosts("smb", { address: "//fs/My Share" })).toEqual(["fs"]);
            expect(dialedHosts("smb", { address: "//fs/share", username: "backup", domain: "CORP" })).toEqual(["fs"]);
        });

        it("refuses a server smbclient or rpcclient would dial elsewhere than the check looks", () => {
            // `#20` is a NetBIOS name type smbclient strips, a binding string sends rpcclient to the
            // host inside it, and the rest are names no resolver knows, which the tools would ask
            // the local network for by NetBIOS.
            for (const address of ["//10.0.0.9#20/share", "//ncacn_ip_tcp:10.0.0.9[135]/share", "//fs[10.0.0.9]/share", "//10.0.0.9:445/share", "//[fd00::9]/share", "//user@10.0.0.9/share", "//10.0.0.9%eth0/share", "//fs\u00e9.example/share", "//.fs/share"]) {
                expect(() => dialedHosts("smb", { address }), address).toThrow(HostFormatError);
            }
        });

        it("refuses a user or a domain that names a Kerberos realm, whose KDC smbclient finds on its own", () => {
            expect(() => dialedHosts("smb", { address: "//fs/share", username: "backup@corp.example" })).toThrow(HostFormatError);
            expect(() => dialedHosts("smb", { address: "//fs/share", username: "backup", domain: "x@corp.example" })).toThrow(HostFormatError);
        });

        it("refuses an address of another form, which smbclient would read otherwise", () => {
            for (const address of ["fileserver/share", "//fileserver", "///fileserver/share", "-L 10.0.0.9", "//-L/share", "smb://fileserver/share", "", "// fileserver/share"]) {
                expect(() => dialedHosts("smb", { address }), address).toThrow(HostFormatError);
            }
        });
    });
});
