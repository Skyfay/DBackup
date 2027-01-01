/**
 * Loads src/server for `pnpm dev` through Vite, so a change there or in a service it uses counts a
 * moment later without a restart, and hands out the pages of src/client from source. Never part of
 * the image, which runs what `pnpm build` made.
 */

import type { RequestListener, Server } from "node:http";
import path from "node:path";

import { createServer, createServerModuleRunner } from "vite";
import { ESModulesEvaluator } from "vite/module-runner";

import type { ClientFiles } from "../src/server/client-files";

type ServerModule = typeof import("../src/server/app");

const ENTRY = "/src/server/app.ts";

/** Saves that come together, like a checkout of a branch, reload once. */
const SETTLE_MS = 100;

/** The addresses of Vite: its own modules, the source of the pages and the packages they use. */
const FROM_VITE = /^\/(?:@|src\/|node_modules\/)/;

/** What `@vitejs/plugin-react` asks for when a server writes the document itself, then the entry of the pages. */
const DEV_HEAD = `<script type="module">
import { injectIntoGlobalHook } from "/@react-refresh";
injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
</script>
<script type="module" src="/@vite/client"></script>
<script type="module" src="/src/client/main.tsx"></script>`;

/**
 * Node finds the named exports of most CommonJS packages, but not of all, like those of ssh2.
 * Whatever is missing by its name is looked up on the default export, as bundlers do.
 */
class Evaluator extends ESModulesEvaluator {
    async runExternalModule(file: string): Promise<object> {
        const loaded = (await import(file)) as Record<string | symbol, unknown>;
        const whole = loaded.default;
        if (whole === null || (typeof whole !== "object" && typeof whole !== "function")) return loaded;
        return new Proxy(loaded, {
            get: (target, name) => (name in target ? target[name] : (whole as Record<string | symbol, unknown>)[name]),
            has: (target, name) => name in target || name in (whole as object),
        });
    }
}

/**
 * The names the dev server is opened at besides localhost, like the one of a dev box reached over a
 * VPN. Taken from the addresses the app is opened at anyway, so `.env` stays the one place for them.
 */
function ownHosts(): string[] {
    const urls = [process.env.BETTER_AUTH_URL, ...(process.env.TRUSTED_ORIGINS?.split(",") ?? [])];
    return urls.flatMap((url) => (url && URL.canParse(url.trim()) ? [new URL(url.trim()).hostname] : []));
}

export interface DevApp {
    handle: RequestListener;
    start: ServerModule["start"];
}

export async function loadDevApp(root: string, server: Server): Promise<DevApp> {
    const vite = await createServer({
        root,
        appType: "custom",
        logLevel: "warn",
        // server/dev.ts read them, and no page takes a value from there.
        envDir: false,
        server: {
            middlewareMode: true,
            hmr: { server },
            allowedHosts: ownHosts(),
            // Only the source of the pages and the packages, never the database or the settings beside them.
            fs: { allow: ["src", "node_modules"].map((folder) => path.join(root, folder)) },
            watch: { ignored: ["**/dist/**", "**/docs/**", "**/website/**", "**/tests/**", "**/e2e/**", "**/prisma/**"] },
        },
    });
    // A restart of Vite alone would cut off the modules the server loads later.
    vite.restart = async () => console.log("[Server] The config of Vite changed, which counts after a restart of pnpm dev");
    const environment = vite.environments.ssr;
    const runner = createServerModuleRunner(environment, { hmr: false, evaluator: new Evaluator() });
    const client: ClientFiles = { dir: path.join(root, "public"), head: () => DEV_HEAD };

    const load = async () => {
        const loaded: ServerModule = await runner.import(ENTRY);
        return { app: await loaded.createServerApp(client), start: loaded.start };
    };
    const first = await load();
    let current = first.app;

    const reload = async () => {
        runner.clearCache();
        environment.moduleGraph.invalidateAll();
        try {
            const previous = current;
            current = (await load()).app;
            await previous.close();
            console.log("[Server] Reloaded");
        } catch (error: unknown) {
            console.error("[Server] The change does not load, the last version keeps running:", error);
        }
    };

    let timer: NodeJS.Timeout | undefined;
    let running = Promise.resolve();
    vite.watcher.on("all", (_event, file) => {
        // Only what the server loaded. A change of a page alone is for the browser.
        if (!environment.moduleGraph.getModulesByFile(file)) return;
        clearTimeout(timer);
        timer = setTimeout(() => { running = running.then(reload); }, SETTLE_MS);
    });

    return {
        handle: (req, res) => {
            if (!FROM_VITE.test(req.url ?? "")) return current.handle(req, res);
            vite.middlewares(req, res, () => void res.writeHead(404).end());
        },
        start: first.start,
    };
}
