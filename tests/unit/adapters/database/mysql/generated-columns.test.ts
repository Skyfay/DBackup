// @vitest-environment node
import { mkdtemp, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import { Readable } from "stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGeneratedColumnsStream, holdsGeneratedValues } from "@/lib/adapters/database/mysql/generated-columns";

/** Sends `input` through the stream in chunks of `size` bytes and collects what comes out. */
async function rewrite(input: Buffer | string, size = 64 * 1024): Promise<Buffer> {
    const bytes = Buffer.from(input as string);
    const chunks: Buffer[] = [];
    for (let offset = 0; offset < bytes.length; offset += size) chunks.push(bytes.subarray(offset, offset + size));
    const out: Buffer[] = [];
    for await (const chunk of Readable.from(chunks).pipe(createGeneratedColumnsStream())) out.push(chunk as Buffer);
    return Buffer.concat(out);
}

const CUSTOMERS = [
    "CREATE TABLE `customers` (",
    "  `id` int NOT NULL AUTO_INCREMENT,",
    "  `name` varchar(200) DEFAULT NULL,",
    "  `up` varchar(200) GENERATED ALWAYS AS (upper(`name`)) STORED,",
    "  `tail` int DEFAULT NULL,",
    "  `len` int GENERATED ALWAYS AS (length(`name`)) VIRTUAL,",
    "  PRIMARY KEY (`id`)",
    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;",
    "",
].join("\n");

describe("the values of generated columns in a MySQL dump", () => {
    it("become DEFAULT, stored and virtual ones, in rows on lines of their own", async () => {
        const out = await rewrite(`${CUSTOMERS}INSERT INTO \`customers\` VALUES\n(1,'a','A',10,1),\n(2,NULL,NULL,20,NULL);\nUNLOCK TABLES;\n`);

        expect(out.toString()).toBe(`${CUSTOMERS}INSERT INTO \`customers\` VALUES\n(1,'a',DEFAULT,10,DEFAULT),\n(2,NULL,DEFAULT,20,DEFAULT);\nUNLOCK TABLES;\n`);
    });

    it("become DEFAULT in rows on the line of the statement, for every statement that inserts", async () => {
        for (const start of ["INSERT INTO", "INSERT  IGNORE INTO", "REPLACE INTO"]) {
            const out = await rewrite(`${CUSTOMERS}${start} \`customers\` VALUES (1,'a','A',10,1),(2,'b','B',20,1);`);

            expect(out.toString()).toBe(`${CUSTOMERS}${start} \`customers\` VALUES (1,'a',DEFAULT,10,DEFAULT),(2,'b',DEFAULT,20,DEFAULT);`);
        }
    });

    it("are found by name when the statement names its columns", async () => {
        const out = await rewrite(`${CUSTOMERS}INSERT INTO \`customers\` (\`up\`, \`id\`, \`len\`) VALUES\n('A',1,1);\n`);

        expect(out.toString()).toBe(`${CUSTOMERS}INSERT INTO \`customers\` (\`up\`, \`id\`, \`len\`) VALUES\n(DEFAULT,1,DEFAULT);\n`);
    });

    it("are not looked for in a dump of MySQL's own mysqldump, which leaves the generated columns out", async () => {
        const dump = `${CUSTOMERS}INSERT INTO \`customers\` (\`id\`, \`name\`, \`tail\`) VALUES (1,'a',10),(2,'b',20);\n`;

        expect((await rewrite(dump)).toString()).toBe(dump);
    });

    it("are told apart from commas, brackets, quotes and semicolons inside a text, wherever a chunk ends", async () => {
        const name = Buffer.concat([Buffer.from("'a),(1,\\'x\\',\\\\\\');\\n 🎉"), Buffer.from([0xff, 0x00, 0x29, 0x2c]), Buffer.from("\\\\'")]);
        const row = (up: string | Buffer, len: string) => Buffer.concat([Buffer.from(`${CUSTOMERS}INSERT INTO \`customers\` VALUES\n(1,`), name, Buffer.from(","), Buffer.from(up as string), Buffer.from(`,10,${len});\nSELECT 1;\n`)]);
        const expected = row("DEFAULT", "DEFAULT");

        for (const size of [1, 2, 3, 7, 64, 64 * 1024]) {
            expect((await rewrite(row(name, "12"), size)).equals(expected), `chunks of ${size}`).toBe(true);
        }
    });

    it("only belong to a column that is generated, not to one whose comment or values say so", async () => {
        const dump = [
            "CREATE TABLE `t` (",
            "  `c` int DEFAULT NULL COMMENT 'it''s \\' GENERATED ALWAYS AS (1)',",
            "  `e` enum('GENERATED ALWAYS AS (1)') DEFAULT NULL",
            ") ENGINE=InnoDB;",
            "INSERT INTO `t` VALUES",
            "(1,NULL);",
            "",
        ].join("\n");

        expect((await rewrite(dump)).toString()).toBe(dump);
    });

    it("leave the other tables alone, also a table of the same name in the next database", async () => {
        const plain = "CREATE TABLE `customers` (\n  `id` int DEFAULT NULL,\n  `b` int DEFAULT NULL\n) ENGINE=InnoDB;\nINSERT INTO `customers` VALUES\n(1,2);\n";
        const dump = `${CUSTOMERS}${plain}`;

        expect((await rewrite(dump)).toString()).toBe(dump);
    });

    it("handle names with backticks, commas and brackets", async () => {
        const table = "CREATE TABLE `we``ird, (t)` (\n  `a, (b)` int DEFAULT NULL,\n  `g``1` int GENERATED ALWAYS AS (1) VIRTUAL\n) ENGINE=InnoDB;\n";
        const out = await rewrite(`${table}INSERT INTO \`we\`\`ird, (t)\` (\`a, (b)\`, \`g\`\`1\`) VALUES (1,1);\n`);

        expect(out.toString()).toBe(`${table}INSERT INTO \`we\`\`ird, (t)\` (\`a, (b)\`, \`g\`\`1\`) VALUES (1,DEFAULT);\n`);
    });

    it("leave the body of a trigger or a routine alone", async () => {
        const dump = `${CUSTOMERS}DELIMITER ;;\nCREATE PROCEDURE \`p\`()\nBEGIN\nSELECT '\nINSERT INTO \`customers\` VALUES\n(1,2,3,4,5);';\nEND ;;\nDELIMITER ;\n`;
        const out = await rewrite(`${dump}INSERT INTO \`customers\` VALUES\n(1,'a','A',10,1);\n`);

        expect(out.toString()).toBe(`${dump}INSERT INTO \`customers\` VALUES\n(1,'a',DEFAULT,10,DEFAULT);\n`);
    });

    it("stay as they are when a row does not fit the columns, or the character set hides the end of a text", async () => {
        const misfit = `${CUSTOMERS}INSERT INTO \`customers\` VALUES\n(1,'a','A');\n`;
        const gbk = `/*!40101 SET NAMES gbk */;\n${CUSTOMERS}INSERT INTO \`customers\` VALUES\n(1,'a','A',10,1);\n`;

        expect((await rewrite(misfit)).toString()).toBe(misfit);
        expect((await rewrite(gbk)).toString()).toBe(gbk);
    });
});

describe("whether a dump holds values of generated columns", () => {
    let folder: string;
    beforeAll(async () => { folder = await mkdtemp(path.join(os.tmpdir(), "generated-columns-")); });
    afterAll(() => rm(folder, { recursive: true, force: true }));

    const holds = async (dump: string) => {
        const file = path.join(folder, "dump.sql");
        await writeFile(file, dump);
        return holdsGeneratedValues(file);
    };

    it("is true for the dump of an earlier version, and false once it is rewritten", async () => {
        const dump = `${CUSTOMERS}INSERT INTO \`customers\` VALUES\n(1,'a','A',10,1);\n${"-- more\n".repeat(400_000)}`;

        expect(await holds(dump)).toBe(true);
        expect(await holds((await rewrite(dump)).toString())).toBe(false);
    });

    it("is false for a dump without generated columns, and for an empty one", async () => {
        expect(await holds("CREATE TABLE `t` (\n  `a` int DEFAULT NULL\n) ENGINE=InnoDB;\nINSERT INTO `t` VALUES\n(1);\n")).toBe(false);
        expect(await holds("")).toBe(false);
    });
});
