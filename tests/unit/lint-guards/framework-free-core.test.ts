// @vitest-environment node
/**
 * `src/lib`, `src/services` and `src/server` stay free of Next.js, so the backup engine and the business rules
 * keep working under another server. Responses are the standard `Response`, and the headers of a
 * request come from `requestHeaders()`, the one module that asks the framework for them. The
 * browser in turn takes only types from `src/server`, whose code would end up in its bundle.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../../src");
const ALLOWED = new Set(["lib/server/request-headers.ts"]);

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

describe("the core of the app", () => {
    it("never imports Next.js outside the request headers module", () => {
        const files = [...sourceFiles(path.join(SRC, "lib")), ...sourceFiles(path.join(SRC, "services")), ...sourceFiles(path.join(SRC, "server"))];
        const importers = files.filter((file) => {
            if (ALLOWED.has(path.relative(SRC, file))) return false;
            const code = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
            return /(from\s+|import\(\s*)["']next(\/[^"']*)?["']/.test(code);
        });
        expect(importers.map((file) => path.relative(SRC, file)), "Keep Next.js in src/app, or read the request through requestHeaders()").toEqual([]);
    });

    it("gives the browser only its types", () => {
        const files = sourceFiles(SRC).filter((file) => {
            return /^(client|components|hooks)\//.test(path.relative(SRC, file)) || /^["']use client["']/m.test(fs.readFileSync(file, "utf8"));
        });
        const importers = files.filter((file) => /^(?:import|export)\s+(?!type\b)[^"']*["']@\/server\/|import\(\s*["']@\/server\//m.test(fs.readFileSync(file, "utf8")));
        expect(files.length).toBeGreaterThan(100);
        expect(importers.map((file) => path.relative(SRC, file)), "Call the action through src/client/actions, or take its types with `import type`").toEqual([]);
    });

    it("loads what a page shows in src/server/pages, never in the page", () => {
        // The documents that hold their first data, and the name of the instance in the title.
        const DOCUMENTS = ["app/dashboard/layout.tsx", "app/invite/page.tsx", "app/layout.tsx", "app/page.tsx"];
        const loading = sourceFiles(path.join(SRC, "app")).filter((file) => /^import\s+(?!type\b)[^"']*["']@\/(server|services|lib\/(auth|tenant|prisma|server))\b/m.test(fs.readFileSync(file, "utf8")));
        expect(loading.map((file) => path.relative(SRC, file)).sort(), "Give the page a route in src/server/routes/pages.ts and a component in src/components/pages").toEqual(DOCUMENTS);
    });
});
