/**
 * Lint Guard: the Docker image has every program the code calls.
 *
 * The image holds only the programs and the parts of Prisma that DBackup needs, so a new program
 * is missing in it until someone adds it, and the code works on every developer's machine all the
 * same. This reads the programs out of the code and compares them with PROGRAMS of
 * scripts/check-image.js, which the Docker build starts one by one.
 *
 * A program of Debian itself goes into DEBIAN, one that never runs in the image into ELSEWHERE.
 *
 * Run with: pnpm test tests/unit/lint-guards/image-contents.test.ts
 */

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import { createRequire } from "module";
import * as path from "path";

const ROOT = path.resolve(__dirname, "../../..");
const load = createRequire(import.meta.url);
const { PROGRAMS, programProblems } = load(path.join(ROOT, "scripts/check-image.js")) as {
    PROGRAMS: Record<string, { args: string[]; answers: RegExp; exits?: number }>;
    programProblems: (programs: Record<string, { args: string[]; answers: RegExp; exits?: number }>) => string[];
};
const { CHECKED_VERSION } = load(path.join(ROOT, "scripts/trim-prisma.js")) as { CHECKED_VERSION: string };
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf-8");

/** Programs of packages no Debian goes without (essential), so they are in every image. */
const DEBIAN = ["chmod", "echo", "grep", "mkdir", "rm", "rmdir", "sh", "test", "which"];

/** Programs the code calls that never run in the image, with the reason. */
const ELSEWHERE: Record<string, string> = {
    attrib: "a program of Windows, a failure is ignored",
    docker: "runs on the Docker host a source reaches over SSH",
    mongosh: "reads a MongoDB server on a server reached over SSH, the image uses the driver",
};

/** Arguments of which() that are no constant, with the programs behind them. */
const RESOLVED: Record<string, string[][]> = {
    "src/lib/adapters/database/firebird/tools.ts: name": [["isql", "isql-fb"], ["gbak"]],
    "binaryOf(config)": [["sqlite3"]],
};

interface Call { file: string; names: string[] }

function sources(dir: string): string[] {
    return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
        const file = `${dir}/${entry.name}`;
        // The transport runs what an adapter hands it, and the test helpers run nothing in the image.
        if (entry.isDirectory()) return ["src/lib/testing", "src/lib/transport"].includes(file) ? [] : sources(file);
        return /\.tsx?$/.test(entry.name) ? [file] : [];
    });
}

const files = [...sources("src"), "custom-server.ts"].map((file) => ({ file, text: read(file) }));

/** The value of `const NAME = "x"` or `const NAME = ["x", "y"]`, in any of the files. */
function constant(name: string): string[] | null {
    for (const { text } of files) {
        const value = new RegExp(`const ${name}(?::[^=]+)? = (\\[[^\\]]*\\]|"[^"]*")`).exec(text)?.[1];
        if (value) return [...value.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    }
    return null;
}

/** The programs one call names, as groups of alternatives, or null when this cannot tell. */
function programsOf(file: string, text: string, argument: string, viaHost: boolean): string[][] | null {
    const known = RESOLVED[`${file}: ${argument}`] ?? RESOLVED[argument];
    if (known) return known;
    if (/^["'`]/.test(argument)) return [[...argument.matchAll(/["'`]([^"'`\s]+)/g)].map((match) => match[1])];
    const name = argument.replace(/^\.\.\./, "");
    if (/^[A-Z_]+$/.test(name)) {
        const value = constant(name);
        return value && [value];
    }
    // A host runs the path which() found, and that call is read on its own.
    if (viaHost) return [];
    const assigned = [...text.matchAll(new RegExp(`\\b${name} = "([^"]+)"`, "g"))].map((match) => [match[1]]);
    if (assigned.length > 0) return assigned;
    // The parameter of a helper of the file, whose calls name the program.
    return new RegExp(`\\b${name}: string`).test(text) ? [] : null;
}

/** Every call of a program in the code: host.which(), host.exec() and host.spawn() with an array, and child_process. */
function calls(): { found: Call[]; unclear: string[] } {
    const found: Call[] = [];
    const unclear: string[] = [];
    const throughHost = /\.(?:exec|spawn)\(\s*\[\s*([^,\]\s]+)/g;
    const patterns = [
        /\.which\(((?:[^()]|\([^()]*\))+)\)/g,
        throughHost,
        /(?<![.\w])(?<!function )(?:spawn|execFile|execFileAsync|execFileSync|spawnSync)\(\s*([^,)\s]+)/g,
        /(?<![.\w])(?:exec|execAsync|execSync)\(\s*([`"'][^\s`"']+)/g,
    ];
    for (const { file, text } of files) {
        const code = text.replace(/^\s*(\*|\/\/).*$/gm, "");
        for (const pattern of patterns) {
            for (const [, argument] of code.matchAll(pattern)) {
                const groups = programsOf(file, code, argument.trim(), pattern === throughHost);
                if (!groups) unclear.push(`${file}: ${argument}`);
                else found.push(...groups.map((names) => ({ file, names })));
            }
        }
    }
    return { found, unclear };
}

describe("lint guard: the Docker image has what the code calls", () => {
    const { found, unclear } = calls();
    const called = new Set(found.flatMap((call) => call.names));

    it("can tell the program of every call", () => {
        // Name the program in the call or in a constant, or add the call to RESOLVED.
        expect(unclear).toEqual([]);
    });

    it("finds the programs of every kind of call", () => {
        expect([...called]).toEqual(expect.arrayContaining(["pg_dump", "mariadb-dump", "sqlpackage", "sqlite3", "gbak", "rsync", "sshpass", "smbclient", "rpcclient", "openssl"]));
    });

    it("starts every program the code calls in the Docker build", () => {
        // Add a program that is missing here to PROGRAMS in scripts/check-image.js and to the Dockerfile.
        const has = (name: string) => name in PROGRAMS || DEBIAN.includes(name) || name in ELSEWHERE;
        const missing = found.filter((call) => !call.names.some(has)).map((call) => `${call.file} calls ${call.names.join(" or ")}`);
        expect([...new Set(missing)]).toEqual([]);
    });

    it("keeps no program in the list that nothing calls anymore", () => {
        const started = `${read("docker-entrypoint.sh")}\n${read("Dockerfile").split("HEALTHCHECK").pop()}`;
        const unused = Object.keys(PROGRAMS).filter((name) => !called.has(name) && !new RegExp(`\\b${name} `).test(started));
        expect(unused).toEqual([]);
    });

    it("runs the check in the build, as the user of the app and without network", () => {
        const run = read("Dockerfile").replace(/\\\n/g, " ").split("\n").find((line) => line.startsWith("RUN") && line.includes("check-image.js"));
        expect(run).toContain("--network=none");
        expect(run).toMatch(/gosu 1001:1001 node \S*check-image\.js$/);
        expect(read(".dockerignore")).toContain("!scripts/check-image.js\n");
    });

    it("reports a program that is missing, one that fails and one that answers something else", () => {
        const node = process.execPath;
        expect(programProblems({ [node]: { args: ["-p", "'fine'"], answers: /fine/ } })).toEqual([]);
        expect(programProblems({ "no-such-program": { args: [], answers: /./ } })).toHaveLength(1);
        expect(programProblems({ [node]: { args: ["-e", "console.log('fine'); process.exit(3)"], answers: /fine/ } })).toHaveLength(1);
        expect(programProblems({ [node]: { args: ["-p", "'other'"], answers: /fine/ } })).toHaveLength(1);
    });
});

describe("lint guard: the parts of Prisma in the Docker image", () => {
    it("was looked through for the version of the lockfile", () => {
        // A new version of Prisma can need other files. Build the image, which runs the migrations and
        // queries with what trim-prisma.js leaves, look through its lists for files that were added or
        // renamed, run the end-to-end tests, and then set CHECKED_VERSION.
        const lockfile = read("pnpm-lock.yaml");
        for (const name of ["prisma", "@prisma/client"]) {
            const locked = new RegExp(`^      '?${name}'?:\\n        specifier: .+\\n        version: ([\\d.]+)`, "m").exec(lockfile)?.[1];
            expect(locked, name).toBe(CHECKED_VERSION);
        }
    });
});
