// @vitest-environment node
/** The tags of a document, from the manifest of the build. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { builtClient, servedFiles } from "@/server/client-files";
import { clientFiles } from "./server-app";

const MANIFEST = {
    "src/client/main.tsx": { file: "assets/main-1.js", isEntry: true, imports: ["_react-1.js"], css: ["assets/main-1.css"], assets: ["assets/geist-latin-ext-1.woff2", "assets/geist-latin-1.woff2"] },
    "_react-1.js": { file: "assets/react-1.js" },
    "_form-1.js": { file: "assets/form-1.js", imports: ["_react-1.js"] },
    "src/components/pages/login-page.tsx": { file: "assets/login-1.js", imports: ["src/client/main.tsx", "_form-1.js"], css: ["assets/login-1.css"] },
    "src/components/layout/dashboard-shell.tsx": { file: "assets/shell-1.js", imports: ["src/client/main.tsx"] },
};

let remove = () => undefined as void;
afterEach(() => remove());

function built(files: Record<string, string> = {}) {
    const made = clientFiles({ ".vite/manifest.json": JSON.stringify(MANIFEST), ...files });
    remove = made.remove;
    return made.client.dir;
}

describe("the tags of a document", () => {
    it("fetch everything the first page needs at once, each file once, with the font of the text", () => {
        expect(builtClient(built()).head("/").split("\n")).toEqual([
            '<link rel="preload" href="/assets/geist-latin-1.woff2" as="font" type="font/woff2" crossorigin>',
            '<link rel="stylesheet" href="/assets/main-1.css">',
            '<link rel="stylesheet" href="/assets/login-1.css">',
            '<link rel="modulepreload" href="/assets/react-1.js">',
            '<link rel="modulepreload" href="/assets/login-1.js">',
            '<link rel="modulepreload" href="/assets/form-1.js">',
            '<script type="module" src="/assets/main-1.js"></script>',
        ]);
    });

    it("name the frame for a page of the dashboard, and the entry alone for an address without a page", () => {
        const { head } = builtClient(built());
        expect(head("/dashboard/jobs")).toContain("/assets/shell-1.js");
        expect(head("/nowhere")).not.toContain("shell");
        expect(head("/nowhere")).toContain("/assets/main-1.js");
    });

    it("name only modules that exist", () => {
        const source = readFileSync(path.resolve("src/server/client-files.ts"), "utf8");
        const modules = [...source.matchAll(/"(src\/[^"]+\.tsx)"/g)].map((match) => match[1]);
        expect(modules.length).toBeGreaterThan(3);
        expect(modules.filter((file) => !existsSync(path.resolve(file)))).toEqual([]);
    });
});

describe("the files served by their path", () => {
    it("leave out hidden ones and the compressed copies", () => {
        const dir = built({ "logo.svg": "x", "assets/a.js": "x", "assets/a.js.gz": "x", "assets/a.js.br": "x", ".env": "x" });
        expect([...servedFiles(dir)].sort()).toEqual(["/assets/a.js", "/logo.svg"]);
    });
});
