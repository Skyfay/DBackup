/**
 * Loads src/server for `pnpm dev` through Vite, so a change there or in a service it uses counts a
 * moment later without a restart. Never part of the image, which runs the bundle of
 * scripts/build-server.mjs.
 */

import { createServer, createServerModuleRunner } from "vite";
import { ESModulesEvaluator } from "vite/module-runner";

import type { NextHandler } from "../src/server/next-scope";

type ServerModule = typeof import("../src/server/app");
type ServerApp = Awaited<ReturnType<ServerModule["createServerApp"]>>;

const ENTRY = "/src/server/app.ts";

/** Saves that come together, like a checkout of a branch, reload once. */
const SETTLE_MS = 100;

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

export interface DevApp {
    handle: ServerApp["handle"];
    start: ServerModule["start"];
}

export async function loadDevApp(root: string, next: NextHandler): Promise<DevApp> {
    const vite = await createServer({
        root,
        configFile: false,
        appType: "custom",
        logLevel: "error",
        // `next/headers` stays the real one here, unlike in the bundle. In development the whole process
        // shares one Prisma client, made by whoever asks first, and its tenant filter asks for the
        // headers of every request, those of Next.js included.
        resolve: { tsconfigPaths: true },
        server: {
            middlewareMode: true,
            hmr: false,
            ws: false,
            watch: { ignored: ["**/.next/**", "**/docs/**", "**/website/**", "**/tests/**", "**/e2e/**", "**/prisma/**"] },
        },
        optimizeDeps: { noDiscovery: true },
    });
    const environment = vite.environments.ssr;
    const runner = createServerModuleRunner(environment, { hmr: false, evaluator: new Evaluator() });

    const load = async () => {
        const loaded: ServerModule = await runner.import(ENTRY);
        return { app: await loaded.createServerApp(next), start: loaded.start };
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
        // Only what the server loaded, so a change of a page is left to Next.js.
        if (!environment.moduleGraph.getModulesByFile(file)) return;
        clearTimeout(timer);
        timer = setTimeout(() => { running = running.then(reload); }, SETTLE_MS);
    });

    return { handle: (req, res) => current.handle(req, res), start: first.start };
}
