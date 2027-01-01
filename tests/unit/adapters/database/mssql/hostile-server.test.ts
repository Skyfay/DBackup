// @vitest-environment node
/**
 * What a SQL Server answers reaches the driver before anything of it can be trusted, and a source
 * may point at any server. A packet size of 8 bytes, the length of the header alone, or a
 * `sql_variant` shorter than its own header sent the driver into a loop that froze the whole
 * process, and a server that refused encryption got the login in clear. The driver runs in a worker
 * here, so a version that freezes fails the test instead of hanging it.
 */
import { createServer, type AddressInfo, type Server } from "node:net";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

const PRELOGIN = 0x12;
const LOGIN = 0x10;
const QUERY = 0x01;

const packet = (body: Buffer) => {
    const header = Buffer.from([0x04, 0x01, 0, 0, 0, 0, 1, 0]);
    header.writeUInt16BE(body.length + header.length, 2);
    return Buffer.concat([header, body]);
};

const token = (type: number, body: Buffer) => {
    const header = Buffer.alloc(3);
    header[0] = type;
    header.writeUInt16LE(body.length, 1);
    return Buffer.concat([header, body]);
};

const text = (value: string) => Buffer.concat([Buffer.from([value.length]), Buffer.from(value, "utf16le")]);

/** Version 16 of the server, which supports no encryption. */
const preloginAnswer = packet(Buffer.from([0, 0, 11, 0, 6, 1, 0, 17, 0, 1, 0xff, 16, 0, 0, 0, 0, 0, 2]));

/** The login succeeded, and the packets are `size` bytes long from now on. */
const loginAnswer = (size: string) => packet(Buffer.concat([
    token(0xad, Buffer.concat([Buffer.from([1, 0x74, 0, 0, 4]), text("SQL"), Buffer.from([16, 0, 0, 0])])),
    token(0xe3, Buffer.concat([Buffer.from([4]), text(size), text("4096")])),
    Buffer.from([0xfd, ...Buffer.alloc(12)]),
]));

/** One column of the type `sql_variant`, like SERVERPROPERTY returns, and a row whose value is 1 byte long and claims 8 bytes of properties. */
const variantAnswer = packet(Buffer.concat([
    Buffer.from([0x81, 1, 0, 0, 0, 0, 0, 1, 0, 0x62, 0x49, 0x1f, 0, 0]), text("v"),
    Buffer.from([0xd1, 1, 0, 0, 0, 0xad, 8, 0, 0]),
]));

/** Connects and sends a request, like every call of the adapter, and reports how it ended. */
const CLIENT = `
    const { parentPort, workerData } = require("node:worker_threads");
    const sql = require("mssql");
    const pool = new sql.ConnectionPool({
        server: "127.0.0.1", port: workerData.port, user: "sa", password: "test",
        options: { encrypt: workerData.encrypt, trustServerCertificate: true, connectTimeout: 2000, requestTimeout: 2000 },
    });
    pool.on("error", () => undefined);
    pool.connect().then(() => pool.request().query("SELECT 1")).then(
        () => parentPort.postMessage("answered"),
        () => parentPort.postMessage("refused"),
    );
`;

describe("a SQL Server that answers what no real one does", () => {
    let server: Server | undefined;
    let worker: Worker | undefined;
    let received: number[];

    /** Runs the client against a server that answers a login and a query like this, and returns how it ended. */
    async function outcomeWith(answers: { login: Buffer; query?: Buffer }, encrypt = false): Promise<unknown> {
        received = [];
        server = createServer((socket) => {
            socket.on("error", () => undefined);
            socket.on("data", (data) => {
                received.push(data[0]);
                if (data[0] === PRELOGIN) socket.write(preloginAnswer);
                if (data[0] === LOGIN) socket.write(answers.login);
                if (data[0] === QUERY && answers.query) socket.write(answers.query);
            });
        });
        await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));

        worker = new Worker(CLIENT, { eval: true, workerData: { port: (server.address() as AddressInfo).port, encrypt } });
        return Promise.race([
            new Promise((resolve) => worker!.once("message", resolve)),
            new Promise((resolve) => worker!.once("error", resolve)),
            new Promise((resolve) => setTimeout(() => resolve("frozen"), 10_000)),
        ]);
    }

    afterEach(async () => {
        await worker?.terminate();
        server?.close();
    });

    it.each(["8", "0", "-1"])("fails the connection when it names packets of %s bytes, instead of freezing the process", async (size) => {
        expect(await outcomeWith({ login: loginAnswer(size) })).toBe("refused");
        expect(received).toContain(LOGIN);
    }, 20_000);

    it("fails the query when a sql_variant is shorter than its header, instead of freezing the process", async () => {
        expect(await outcomeWith({ login: loginAnswer("4096"), query: variantAnswer })).toBe("refused");
        expect(received).toContain(QUERY);
    }, 20_000);

    it("never gets the login in clear when it refuses the encryption the source asks for", async () => {
        expect(await outcomeWith({ login: loginAnswer("4096") }, true)).toBe("refused");
        expect(received).toContain(PRELOGIN);
        expect(received).not.toContain(LOGIN);
    }, 20_000);
});
