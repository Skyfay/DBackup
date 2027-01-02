import { isBuiltin } from "node:module";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Ends the build when a module of Node gets into the browser, which mostly means code of the server came along with it. */
const noNodeModules = (): Plugin => ({
    name: "dbackup:no-node-modules",
    apply: "build",
    enforce: "pre",
    resolveId(id, importer) {
        if (isBuiltin(id)) this.error(`${importer} imports ${id}, which no browser has`);
    },
});

/** The browser side of DBackup. `pnpm build` writes it to dist/client, `pnpm dev` serves it through server/dev-loader.ts. */
export default defineConfig({
    plugins: [noNodeModules(), react(), tailwindcss()],
    resolve: { tsconfigPaths: true },
    // The logger asks for its level, which only the server has one of.
    define: { "process.env.LOG_LEVEL": "undefined" },
    build: {
        outDir: "dist/client",
        // The server reads the names of the files from it, see src/server/client-files.ts.
        manifest: true,
        // The reader of the API reference is a large one, which only its own page loads.
        chunkSizeWarningLimit: 2000,
        rollupOptions: { input: "src/client/main.tsx" },
    },
});
