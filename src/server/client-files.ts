import fs from "node:fs";
import path from "node:path";

/** The browser side of DBackup: its files and the tags that start it in a document. */
export interface ClientFiles {
    /** The folder whose files are served by their path, like `/logo.svg`. */
    dir: string;
    /** The tags for the document of a page. */
    head: (page: string) => string;
}

/** An entry of the manifest of Vite, a file of the build and what it needs. */
interface Chunk {
    file: string;
    css?: string[];
    assets?: string[];
    imports?: string[];
}

const ENTRY = "src/client/main.tsx";

/** The modules a document needs beside the entry, so the browser fetches them together and not one after the other. */
function modulesOf(page: string): string[] {
    if (page === "/") return ["src/components/pages/login-page.tsx"];
    if (page === "/invite") return ["src/components/pages/invitation-page.tsx"];
    return page.startsWith("/dashboard") ? ["src/components/layout/dashboard-shell.tsx"] : [];
}

/** The files `pnpm build` made in `dir`, with the tags of its manifest. */
export function builtClient(dir: string): ClientFiles {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, ".vite/manifest.json"), "utf8")) as Record<string, Chunk>;

    /** A chunk with everything it imports, each once. */
    const withImports = (names: string[], found = new Set<string>()) => {
        for (const name of names) {
            if (found.has(name) || !manifest[name]) continue;
            found.add(name);
            withImports(manifest[name].imports ?? [], found);
        }
        return found;
    };
    const font = manifest[ENTRY].assets?.find((file) => /\/geist-latin-(?!ext-)[^/]*\.woff2$/.test(file));
    const entry = withImports([ENTRY]);

    return {
        dir,
        head: (page) => {
            const chunks = withImports([ENTRY, ...modulesOf(page)]);
            const styles = new Set([...chunks].flatMap((name) => manifest[name].css ?? []));
            return [
                font ? `<link rel="preload" href="/${font}" as="font" type="font/woff2" crossorigin>` : "",
                ...[...styles].map((file) => `<link rel="stylesheet" href="/${file}">`),
                ...[...new Set([...entry, ...chunks])].filter((name) => name !== ENTRY).map((name) => `<link rel="modulepreload" href="/${manifest[name].file}">`),
                `<script type="module" src="/${manifest[ENTRY].file}"></script>`,
            ].filter(Boolean).join("\n");
        },
    };
}

/** Every file below a folder by its path from there, without hidden ones and the compressed copies beside some. */
export function servedFiles(dir: string): ReadonlySet<string> {
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    const paths = files.map((entry) => `/${path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")}`);
    return new Set(paths.filter((file) => !file.includes("/.") && !/\.(br|gz)$/.test(file)));
}
