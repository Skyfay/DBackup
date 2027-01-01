#!/usr/bin/env node
/**
 * Puts a gzip and a Brotli copy beside every text file of the browser build, which the server hands
 * out as they are. Once at build they can be packed as small as it gets. Run by `pnpm build`.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/client");
const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

/** Below this a copy saves less than the packet it is sent in. */
const WORTH_BYTES = 1024;

const files = (await fs.readdir(dir, { recursive: true })).filter((file) => /\.(js|css|svg|yaml|ico)$/.test(file));
await Promise.all(files.map(async (file) => {
    const full = path.join(dir, file);
    const content = await fs.readFile(full);
    if (content.length < WORTH_BYTES) return;
    await fs.writeFile(`${full}.gz`, await gzip(content, { level: 9 }));
    await fs.writeFile(`${full}.br`, await brotli(content, { params: { [zlib.constants.BROTLI_PARAM_SIZE_HINT]: content.length } }));
}));
