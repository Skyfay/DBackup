// @vitest-environment node
/**
 * What the image leaves out of the Prisma CLI and the generated client. The Docker build proves
 * that the rest works, these hold what has to stay and what ends the build.
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const { trimCli, trimClient } = createRequire(import.meta.url)(path.join(process.cwd(), "scripts", "trim-prisma.js")) as {
    trimCli: (target: string) => void;
    trimClient: (target: string, cli: string, cliInImage: string) => void;
};

const ENGINE = "libquery_engine-debian-openssl-3.0.x.so.node";
const CLI_ENGINE = `node_modules/.pnpm/@prisma+engines@1.0.0/node_modules/@prisma/engines/${ENGINE}`;
const CLIENT = "node_modules/.pnpm/@prisma+client@1.0.0/node_modules";
let dir = "";

function files(folder: string, contents: Record<string, string>) {
    for (const [name, content] of Object.entries(contents)) {
        mkdirSync(path.dirname(path.join(dir, folder, name)), { recursive: true });
        writeFileSync(path.join(dir, folder, name), content);
    }
}

const has = (...names: string[]) => existsSync(path.join(dir, ...names));
const trim = () => trimClient(path.join(dir, "client"), path.join(dir, "cli"), "/opt/prisma-cli");

beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "trim-prisma-"));
    files("cli", {
        [CLI_ENGINE]: "engine",
        "node_modules/.pnpm/@prisma+engines@1.0.0/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x": "schema engine",
        "node_modules/.pnpm/prisma@1.0.0/node_modules/prisma/build/index.js": "cli",
        "node_modules/.pnpm/prisma@1.0.0/node_modules/prisma/build/prisma_schema_build_bg.wasm": "schema",
        "node_modules/.pnpm/prisma@1.0.0/node_modules/prisma/build/public/index.html": "studio",
        "node_modules/.pnpm/prisma@1.0.0/node_modules/prisma/build/query_engine_bg.postgresql.wasm": "postgresql",
        "node_modules/.pnpm/prisma@1.0.0/node_modules/prisma/build/new-in-this-version.js": "new",
    });
    files("client", {
        [`${CLIENT}/@prisma/client/runtime/library.js`]: "runtime",
        [`${CLIENT}/@prisma/client/runtime/edge.js`]: "runtime of edge functions",
        [`${CLIENT}/@prisma/client/index.js`]: "client",
        [`${CLIENT}/@prisma/client/index.d.ts`]: "types",
        [`${CLIENT}/.prisma/client/index.js`]: "generated",
        [`${CLIENT}/.prisma/client/schema.prisma`]: "schema",
        [`${CLIENT}/.prisma/client/${ENGINE}`]: "engine",
    });
});

afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe("the parts of Prisma the image leaves out", () => {
    it("keeps the engines of the migrations and every file of the CLI it does not know", () => {
        trimCli(path.join(dir, "cli"));
        const build = path.join("cli", "node_modules/.pnpm/prisma@1.0.0/node_modules/prisma/build");
        expect(has("cli", CLI_ENGINE)).toBe(true);
        expect(has("cli", "node_modules/.pnpm/@prisma+engines@1.0.0/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x")).toBe(true);
        for (const name of ["index.js", "prisma_schema_build_bg.wasm", "new-in-this-version.js"]) expect(has(build, name), name).toBe(true);
        for (const name of ["public", "query_engine_bg.postgresql.wasm"]) expect(has(build, name), name).toBe(false);
    });

    it("keeps the runtime the client loads and links its engine to the one of the CLI", () => {
        trim();
        for (const name of ["@prisma/client/runtime/library.js", "@prisma/client/index.js", ".prisma/client/index.js", ".prisma/client/schema.prisma"]) {
            expect(has("client", CLIENT, name), name).toBe(true);
        }
        for (const name of ["@prisma/client/runtime/edge.js", "@prisma/client/index.d.ts"]) expect(has("client", CLIENT, name), name).toBe(false);
        const engine = path.join(dir, "client", CLIENT, ".prisma/client", ENGINE);
        expect(lstatSync(engine).isSymbolicLink()).toBe(true);
        expect(readlinkSync(engine)).toBe(`/opt/prisma-cli/${CLI_ENGINE}`);
    });

    it("ends the build when the client and the CLI have different engines", () => {
        files("cli", { [CLI_ENGINE]: "engine of another version" });
        expect(trim).toThrow("different engines");
    });

    it("ends the build when a new version names the runtime differently", () => {
        rmSync(path.join(dir, "client", CLIENT, "@prisma/client/runtime/library.js"));
        expect(trim).toThrow("no runtime/library.js anymore");
    });
});
