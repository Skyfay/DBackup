/**
 * What a browser opens by its address: the documents of the pages and the files they load.
 * Everything no other route takes ends here.
 */

import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply } from "fastify";

import { getViewer } from "@/lib/auth/access-control";
import { loginHref } from "@/lib/auth/sign-in-target";
import type { DocumentAnswer } from "@/lib/core/document-answer";
import { DASHBOARD_PATHS, documentTitle, movedPage } from "@/lib/core/pages";
import { wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";
import { getInstanceName } from "@/services/system/system-settings-service";
import { servedFiles, type ClientFiles } from "../client-files";
import { writeDocument } from "../document";
import { addRequestScope } from "../hooks/request-scope";
import { invitationPage } from "../pages/invitation";
import { loginPage } from "../pages/login";
import { dashboardShell } from "../pages/shell";
import { requestPath, withoutHost } from "../request-path";
import { leaveBodyUnread } from "../web";

const log = logger.child({ module: "Server" });

/** A document holds what belongs to the person who asked, so nobody keeps a copy. */
const NEVER_KEPT = "private, no-cache, no-store, max-age=0, must-revalidate";

const NOT_FOUND = { success: false, error: "Not found", message: "Not found" };

/** What a document opens with: what the first page shows, or the address to open instead. */
type Opening = { goTo: string } | { answer?: DocumentAnswer; instanceName?: string | null };

const DASHBOARD: ReadonlySet<string> = new Set(DASHBOARD_PATHS);

async function opening(page: string, url: string, query: Record<string, unknown>): Promise<Opening> {
    if (page === "/") {
        const answer = await loginPage(query);
        return answer.props ? { answer: { name: "login", answer }, instanceName: answer.props.model.instanceName } : { goTo: answer.goTo ?? "/dashboard" };
    }
    if (page === "/invite") {
        const answer = await invitationPage(query);
        return { answer: { name: "invitation", answer }, instanceName: answer.props.look.instanceName };
    }
    if (!DASHBOARD.has(page)) return { instanceName: await getInstanceName() };

    const viewer = await getViewer();
    if (!viewer) return { goTo: loginHref(withoutHost(url)) };
    const props = await dashboardShell(viewer);
    return { answer: { name: "shell", answer: { props } }, instanceName: props.instanceName };
}

export function documentRoutes(app: FastifyInstance, client: ClientFiles): void {
    app.register(async (scope) => {
        addRequestScope(scope);
        leaveBodyUnread(scope);
        // Only for `sendFile`, which also finds the copies `pnpm build` compressed.
        scope.register(fastifyStatic, { root: client.dir, serve: false, preCompressed: true });
        const files = servedFiles(client.dir);

        const send = async (reply: FastifyReply, page: string, url: string, query: Record<string, unknown>) => {
            let found: Opening = {};
            try {
                found = await opening(page, url, query);
            } catch (error) {
                // The page asks for itself what the document could not bring, and shows that it failed.
                log.error("A document could not be filled", { page }, wrapError(error));
                reply.code(500);
            }
            if ("goTo" in found) return reply.redirect(found.goTo, 307);
            const title = documentTitle(page, found.instanceName);
            return reply.type("text/html; charset=utf-8").send(writeDocument({ title, head: client.head(page), answer: found.answer }));
        };

        scope.all("/*", async (request, reply) => {
            const url = request.raw.url ?? "/";
            const path = requestPath(url);
            if (request.method !== "GET" && request.method !== "HEAD") return reply.code(404).send(NOT_FOUND);
            if (files.has(path)) {
                // The name of a built file changes with what is in it.
                return reply.sendFile(path, path.startsWith("/assets/") ? { maxAge: "1y", immutable: true } : { maxAge: 0 });
            }
            reply.header("Cache-Control", NEVER_KEPT);
            if (/^\/(api|assets)(\/|$)/.test(path)) return reply.code(404).send(NOT_FOUND);

            const query = withoutHost(url).split("?").slice(1).join("?").split("#")[0];
            const page = path.length > 1 ? path.replace(/\/$/, "") : path;
            const moved = movedPage(page, query);
            if (moved) return reply.redirect(moved.to, moved.permanent ? 308 : 307);
            if (page !== path) return reply.redirect(`${page}${query && `?${query}`}`, 308);

            if (page !== "/" && page !== "/invite" && page !== "/docs/api" && !DASHBOARD.has(page)) reply.code(404);
            return send(reply, page, url, request.query as Record<string, unknown>);
        });
    });
}
