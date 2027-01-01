#!/usr/bin/env node
/**
 * Bundles the server under src/server, which every request reaches first, to server/app.mjs.
 * custom-server.ts loads it beside the build of Next.js. Run by `pnpm build`, after `next build`.
 */
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await build({
    absWorkingDir: root,
    entryPoints: ["src/server/app.ts"],
    outfile: "server/app.mjs",
    bundle: true,
    platform: "node",
    target: "node24",
    // node-cron reads import.meta.url, which a CommonJS bundle leaves empty.
    format: "esm",
    // The logs and a few libraries go by the names of classes and functions.
    keepNames: true,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { "next/headers": path.join(root, "src/server/no-next-headers.ts") },
    // The generated Prisma client finds its engine beside itself, and a native module is optional
    // wherever one is asked for.
    external: ["@prisma/client", "*.node"],
    // What the CommonJS packages in the bundle expect.
    banner: {
        js: [
            'import { createRequire as __createRequire } from "node:module";',
            'import { fileURLToPath as __toPath } from "node:url";',
            "const require = __createRequire(import.meta.url);",
            "const __filename = __toPath(import.meta.url);",
            'const __dirname = __toPath(new URL(".", import.meta.url));',
        ].join("\n"),
    },
    logLevel: "warning",
});
