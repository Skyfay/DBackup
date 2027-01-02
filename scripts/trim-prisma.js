#!/usr/bin/env node
/**
 * Takes out of the two Prisma folders of the image what DBackup never loads: the engines for other
 * databases, types, source maps and the builds for browsers. The Dockerfile runs it on what
 * copy-prisma-cli.js copied, and check-image.js then migrates and queries a database with the rest.
 *
 * The folder runtime/ of the client keeps only the files of CLIENT_RUNTIME, everywhere else only
 * what is known to be unneeded goes, so a file a new version adds stays. CHECKED_VERSION is the
 * version this was looked through for. A unit test fails on any other one, see
 * tests/unit/lint-guards/image-contents.test.ts.
 *
 * Usage: node trim-prisma.js cli <folder>
 *        node trim-prisma.js client <folder> <folder of the CLI> <where the CLI is in the image>
 * Plain Node without dependencies, like copy-prisma-cli.js.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("fs");
const path = require("path");

const CHECKED_VERSION = "6.19.3";

/** What the generated client loads to talk to its engine as a library of the process. */
const CLIENT_RUNTIME = ["library.js"];

const UNNEEDED = [/\.d\.[cm]?ts$/, /\.map$/];
/** The engines as WebAssembly, one per database. The CLI needs only its two for schemas. */
const QUERY_ENGINES = /^query_(engine|compiler)_bg\./;
/** Folders of the CLI, by package: Prisma Studio, and the sources, types and second build of effect. */
const CLI_FOLDERS = [["prisma", "build/public"], ["effect", "src"], ["effect", "dist/dts"], ["effect", "dist/esm"]];
const ENGINE = /^libquery_engine-.+\.node$/;

/** Every file under a folder. Links are left out, pnpm links the packages to each other. */
function filesIn(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const at = path.join(dir, entry.name);
        if (entry.isDirectory()) return filesIn(at);
        return entry.isFile() ? [at] : [];
    });
}

const storeOf = (target) => path.join(target, "node_modules", ".pnpm");

/** The folders of a package in the copied store, usually one. */
function packageDirs(target, name) {
    const store = storeOf(target);
    return fs.readdirSync(store)
        .map((entry) => path.join(store, entry, "node_modules", name))
        .filter((dir) => fs.existsSync(dir) && !fs.lstatSync(dir).isSymbolicLink());
}

/** The one file that matches, or an error that names what is missing. */
function only(files, pattern, where) {
    const found = files.filter((file) => pattern.test(path.basename(file)));
    if (found.length !== 1) throw new Error(`Expected one ${pattern} in ${where}, found ${found.length}`);
    return found[0];
}

function trimCli(target) {
    for (const [name, folder] of CLI_FOLDERS) {
        for (const dir of packageDirs(target, name)) fs.rmSync(path.join(dir, folder), { recursive: true, force: true });
    }
    for (const file of filesIn(storeOf(target))) {
        const name = path.basename(file);
        if (UNNEEDED.some((pattern) => pattern.test(name)) || QUERY_ENGINES.test(name)) fs.rmSync(file);
    }
}

/**
 * Trims the client and links its engine to the one of the CLI, which is the same file. The CLI
 * keeps the real one, since it belongs to root.
 */
function trimClient(target, cli, cliInImage) {
    const runtimes = packageDirs(target, "@prisma/client").map((dir) => path.join(dir, "runtime"));
    for (const runtime of runtimes) {
        for (const name of CLIENT_RUNTIME) {
            if (!fs.existsSync(path.join(runtime, name))) throw new Error(`The Prisma client has no runtime/${name} anymore, look through CLIENT_RUNTIME in scripts/trim-prisma.js`);
        }
        for (const file of filesIn(runtime)) {
            if (!CLIENT_RUNTIME.includes(path.relative(runtime, file))) fs.rmSync(file);
        }
    }
    for (const file of filesIn(storeOf(target))) {
        const name = path.basename(file);
        if (UNNEEDED.some((pattern) => pattern.test(name)) || name.endsWith(".wasm")) fs.rmSync(file);
    }

    const engine = only(filesIn(storeOf(target)), ENGINE, target);
    const shared = only(filesIn(storeOf(cli)), ENGINE, cli);
    if (path.basename(engine) !== path.basename(shared) || !fs.readFileSync(engine).equals(fs.readFileSync(shared))) {
        throw new Error(`The client and the CLI of Prisma have different engines: ${path.basename(engine)} and ${path.basename(shared)}`);
    }
    fs.rmSync(engine);
    fs.symlinkSync(path.join(cliInImage, path.relative(cli, shared)), engine);
}

if (require.main === module) {
    const [what, target, cli, cliInImage] = process.argv.slice(2);
    if (what === "cli" && target) trimCli(target);
    else if (what === "client" && target && cli && cliInImage) trimClient(target, cli, cliInImage);
    else throw new Error("Usage: node trim-prisma.js cli <folder> | client <folder> <folder of the CLI> <where the CLI is in the image>");
}

module.exports = { CHECKED_VERSION, trimCli, trimClient };
