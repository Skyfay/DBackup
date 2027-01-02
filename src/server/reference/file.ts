/** The API reference as a file, made from the routes of the server. */

import Fastify from "fastify";
import { stringify } from "yaml";

import { version } from "../../../package.json";
import { serverRoutes } from "../routes";
import { openApiDocument, type ServedRoute } from "./document";
import { ROUTE_NOTES } from "./index";

const HEADER = "# Made by `pnpm api:reference` from the routes in src/server/routes and the texts in src/server/reference. Never edit it by hand.\n";

/** Every route of the API by method and address, like `GET /jobs/:id`. The pages and their actions are not part of it. */
export async function servedRoutes(): Promise<Map<string, ServedRoute>> {
    const served = new Map<string, ServedRoute>();
    const app = Fastify();
    app.addHook("onRoute", ({ method: methods, url: address, config }) => {
        for (const method of [methods].flat()) {
            if (method === "HEAD" || address.includes("*") || address.startsWith("/api/app/")) continue;
            const url = address.replace(/^\/api/, "");
            served.set(`${method} ${url}`, { ...config, method, url });
        }
    });
    serverRoutes(app);
    await app.ready();
    await app.close();
    return served;
}

/** The text of `api-docs/openapi.yaml`. The release flow sets its version line, which comes from `package.json` here. */
export async function referenceFile(): Promise<string> {
    return HEADER + stringify(openApiDocument(version, await servedRoutes(), ROUTE_NOTES), { lineWidth: 0, aliasDuplicateObjects: false });
}
