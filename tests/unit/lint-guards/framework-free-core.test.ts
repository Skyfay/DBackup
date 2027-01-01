// @vitest-environment node
/**
 * `src/lib` and `src/services` know nothing of the server in front of them, so the backup engine and
 * the business rules keep working without it. Responses are the standard `Response`, and the headers
 * of a request come from `requestHeaders()`. The browser in turn takes only types from the server and
 * the services, whose code would end up in its bundle.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../../src");

/** The code of a file without its comments. */
const codeOf = (file: string) => fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

describe("the core of the app", () => {
    it("never imports the server in front of it, nor a library of the pages' routes", () => {
        const files = [...sourceFiles(path.join(SRC, "lib")), ...sourceFiles(path.join(SRC, "services"))];
        const importers = files.filter((file) => /(from\s+|import\(\s*)["'](fastify|@fastify\/|@tanstack\/react-router|next(\/|["'])|@\/client\/|@\/server\/)/.test(codeOf(file)));
        expect(importers.map((file) => path.relative(SRC, file)), "Keep the server in src/server, and read the request through requestHeaders()").toEqual([]);
    });

    it("gives the browser only types of the server and the database", () => {
        const files = ["client", "components", "hooks"].flatMap((dir) => sourceFiles(path.join(SRC, dir)));
        const importers = files.filter((file) => /^(?:import|export)\s+(?!type\b)[^"']*["']@\/(server\/|lib\/(prisma|auth)["'])|import\(\s*["']@\/server\//m.test(fs.readFileSync(file, "utf8")));
        expect(files.length).toBeGreaterThan(100);
        expect(importers.map((file) => path.relative(SRC, file)), "Call the action through src/client/actions, or take its types with `import type`").toEqual([]);
    });
});
