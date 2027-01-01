/**
 * Calls entry points as someone who holds exactly the rights a test gives them, on the database of
 * the tenant sweeps. Nothing a call does counts for the next one: every write is stopped and noted,
 * and so is every request, connection and process on its way out. `exact-rights.test.ts` mocks the
 * modules this file reaches through `ProbeApp`.
 */
import { AsyncLocalStorage } from "async_hooks";
import dns from "dns";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import net from "net";
import os from "os";
import path from "path";
import { vi } from "vitest";
import { NextRequest } from "next/server";
import { ALL_TENANTS, HOME_TENANT_ID } from "@/lib/tenant/home";
import { EVERY_PERMISSION, PLATFORM_PERMISSIONS, isPlatformOnly } from "@/lib/auth/owner-permissions";
import { CHILD_MODELS, TENANT_MODELS } from "@/lib/tenant/prisma-scope";
import { NOW, asText, openSweepDatabase, type SweepApp, type SweepDatabase } from "../unit/tenant/tenant-sweep";
import { inject } from "../unit/server/serve-routes";
import { answerProblems } from "../unit/server/described-answer";
import { freshLimiters } from "../unit/server/server-app";
import { seedExtras } from "./extras";
import { takeResponseCookies } from "@/lib/server/response-cookies";
import type { ServerApp } from "@/server/app";
import type { EntryPoint } from "./inventory";
import type { ActionInput, Input, RouteInput, Who } from "./inputs/types";

/** In every name of Acme, so an answer that holds it holds data of the tenant. */
export const OWN_MARK = "yy-acme-data";

/** What happened during one call, also in work it left running. */
export interface Trace {
    /** The messages of every refusal the code made. */
    refusals: string[];
    writes: string[];
    /** Requests, connections and processes on their way out. */
    outside: string[];
    /** What the code wrote into the log as an error, which an answer only points at. */
    errors: string[];
}

/** What the harness shares with the mocks of its test, created with `vi.hoisted` there. */
export interface ProbeApp extends SweepApp {
    trace: () => Trace | undefined;
}

export interface Answer extends Trace {
    /** The status of a route, 200 for an action that returned and -1 for a call that threw. */
    status: number;
    /** Whether the answer says it worked. */
    ok: boolean;
    text: string;
    /** What the API reference says otherwise about the answer of a route. */
    undescribed: string[];
}

/**
 * Who calls. The rights count for the first four: a platform admin holds what the role gives, in
 * a tenant and in All tenants.
 */
export type Caller = "session" | "apiKey" | "homeApiKey" | "groupAllTenants" | "platformAdmin" | "allTenants" | "nobody";

export interface Harness {
    call(entry: EntryPoint, input: Input, caller: Caller, held: readonly string[]): Promise<Answer>;
    /** From here on every write is noted and takes place, so the work goes on after the first one. */
    letWritesThrough(): void;
    close(): Promise<void>;
}

const PROBE = "probe";
const ROOT = "root";

/** The rights of a group of a tenant and those only a platform group gives, which two rows store. */
const ofPlatform = (held: readonly string[]) => held.filter((permission) => PLATFORM_PERMISSIONS.has(permission) || isPlatformOnly(permission));

/** What a read fills on its way, and the log that says who read it. */
const OF_A_READ = new Set(["StorageListCache", "DatabaseListCache", "HealthCheckLog", "DbVersionHistory", "StorageSnapshot", "AuditLog"]);
/** Writes a platform admin in All tenants never makes: rows of one tenant. */
export const isTenantWrite = (write: string) => {
    const model = write.split(".")[0];
    return (TENANT_MODELS.has(model) || model in CHILD_MODELS) && !OF_A_READ.has(model);
};

const WRITES = /^(create|update|delete|upsert)|^\$executeRaw/;

/** Notes on the session of everyone who signs in, which no entry point makes. */
function isBookkeeping(model: string | undefined, args: unknown): boolean {
    const text = asText(args);
    return (model === "SystemSetting" && text.includes("platform.adminSeen")) || (model === "ApiKey" && text.includes("lastUsedAt"));
}

/** Closes the ways out that `openSweepDatabase` leaves open: sockets and the names of hosts. */
function closeNetwork(app: ProbeApp): () => void {
    const refuse = (what: string) => {
        app.trace()?.outside.push(what);
        return Object.assign(new Error("no network in this test"), { code: "ECONNREFUSED" });
    };
    const connect = vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (this: net.Socket, ...args: unknown[]) {
        const error = refuse(`connect ${asText(args[0])}`);
        // Later, like a real one, and never as an unhandled error of a call that is over already.
        this.on("error", () => undefined);
        setImmediate(() => this.destroy(error));
        return this;
    } as never);
    const lookup = vi.spyOn(dns, "lookup").mockImplementation(((host: string, ...rest: unknown[]) => {
        (rest.at(-1) as (error: Error) => void)(refuse(`lookup ${host}`));
    }) as never);
    const lookupPromise = vi.spyOn(dns.promises, "lookup").mockImplementation((async (host: string) => { throw refuse(`lookup ${host}`); }) as never);
    return () => { connect.mockRestore(); lookup.mockRestore(); lookupPromise.mockRestore(); };
}

let server: Promise<ServerApp> | undefined;

/** Sends a request through the whole server, its hooks included, as the routes get it. */
async function throughServer(request: Request): Promise<Response> {
    server ??= import("@/server/app").then(({ createServerApp }) => createServerApp(async () => { throw new Error("the request went on to Next.js"); }));
    // Every call comes from the same address, which the limits would stop after a few.
    freshLimiters();
    const { pathname, search } = new URL(request.url);
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
    return inject((await server).fastify, request.method, pathname + search, { body, headers: Object.fromEntries(request.headers) });
}

/** The request a route gets, with the login of the caller. */
function requestOf(entry: EntryPoint, input: RouteInput, login: Headers, who: Who): NextRequest {
    const params = input.params ?? {};
    const pathname = entry.route.replace(/\[(?:\.\.\.)?(\w+)\]/g, (_match, name: string) => [params[name]].flat().map((part) => encodeURIComponent(part)).join("/"));
    const headers = new Headers(login);
    const hasBody = input.body !== undefined && !["GET", "HEAD"].includes(entry.name);
    const isForm = input.body instanceof FormData;
    if (hasBody && !isForm) headers.set("content-type", "application/json");
    return new NextRequest(`http://localhost/api/${pathname}?${new URLSearchParams(typeof input.query === "function" ? input.query(who) : input.query)}`, {
        method: entry.name,
        headers,
        ...(hasBody ? { body: isForm ? (input.body as FormData) : JSON.stringify(input.body) } : {}),
    });
}

/** Whether a bulk action worked on none of its records, which it says for each instead of for all. */
function failedForAll(data: unknown): boolean {
    if (!data || typeof data !== "object" || !("failed" in data) || !Array.isArray(data.failed) || data.failed.length === 0) return false;
    return !Object.entries(data).some(([key, list]) => key !== "failed" && Array.isArray(list) && list.length > 0);
}

/** Whether an answer says it worked. `{ success: false }` with status 200 did not. */
function saysOk(value: unknown): boolean {
    if (!value || typeof value !== "object") return true;
    if ("data" in value && failedForAll(value.data)) return false;
    return "success" in value ? value.success !== false : !("valid" in value && value.valid === false);
}

const TIMEOUT_MS = 5_000;

async function within<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${TIMEOUT_MS} ms`)), TIMEOUT_MS); });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function run(entry: EntryPoint, input: Input, login: Headers, who: Who): Promise<Omit<Answer, keyof Trace>> {
    const actions = (entry.kind === "action" ? await import(path.join(__dirname, "../../src", entry.file)) : {}) as Record<string, (...args: unknown[]) => Promise<unknown>>;
    try {
        if (entry.kind === "action") {
            const { result } = await within(takeResponseCookies(() => actions[entry.name](...(input as ActionInput).args(who))));
            return { status: 200, ok: saysOk(result), text: asText(result), undescribed: [] };
        }
        const request = requestOf(entry, input as RouteInput, login, who);
        const response = await within(throughServer(request));
        const undescribed = await answerProblems(entry.name, new URL(request.url).pathname, response);
        const text = await within(response.text());
        let json: unknown;
        try { json = JSON.parse(text); } catch { json = null; }
        return { status: response.status, ok: response.status < 400 && saysOk(json), text, undescribed };
    } catch (error) {
        return { status: -1, ok: false, text: error instanceof Error ? `${error.name}: ${error.message}` : String(error), undescribed: [] };
    }
}

/**
 * Opens the database with two more accounts in Acme: one whose rights each call sets, in its group
 * there and its platform group, and a platform admin. The first also owns an API key of Acme and
 * one of the home tenant.
 */
export async function openHarness(app: ProbeApp): Promise<Harness> {
    const folder = mkdtempSync(path.join(os.tmpdir(), "dbackup-permissions-"));
    // Whatever a call writes to the disk lands in here.
    for (const name of ["tmp", "certs", "folder"]) mkdirSync(path.join(folder, name));
    vi.stubEnv("TMPDIR", path.join(folder, "tmp"));
    vi.stubEnv("CERTS_DIR", path.join(folder, "certs"));
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost");

    const traces = new AsyncLocalStorage<Trace>();
    app.trace = () => traces.getStore();
    const db: SweepDatabase = await openSweepDatabase(app, "permissions", OWN_MARK);
    const { base } = db;
    await base.tenant.updateMany({ where: { id: { in: ["acme", "globex"] } }, data: { sharesWithCustomers: true } });
    await base.platformGroup.create({ data: { id: PROBE, name: "Probe", platformPermissions: "[]", tenantPermissions: "[]", allTenants: true } });
    await base.group.create({ data: { tenantId: "acme", id: "probe-acme", name: "Probe", permissions: "[]" } });
    await base.group.create({ data: { tenantId: HOME_TENANT_ID, id: "probe-home", name: "Probe", permissions: "[]" } });
    for (const [id, platformRole] of [[PROBE, null], [ROOT, "ADMIN"]] as const) {
        await base.user.create({
            data: {
                id, name: id, email: `${id}@acme.example`, emailVerified: true, platformRole, createdAt: NOW, updatedAt: NOW,
                memberships: { create: [{ tenantId: "acme", groupId: "probe-acme" }, { tenantId: HOME_TENANT_ID, groupId: "probe-home" }] },
            },
        });
    }
    const { apiKeyService } = await import("@/services/auth/api-key-service");
    const { runAsTenant } = await import("@/lib/tenant/context");
    const makeKey = async (tenantId: string) => {
        const { rawKey } = await runAsTenant(tenantId, () => apiKeyService.create({ name: `probe ${tenantId}`, permissions: [], userId: PROBE }));
        const { id } = await base.apiKey.findFirstOrThrow({ where: { name: `probe ${tenantId}` } });
        return { rawKey, id };
    };
    const keys = { apiKey: await makeKey("acme"), homeApiKey: await makeKey(HOME_TENANT_ID) };
    await seedExtras(base, path.join(folder, "folder"));

    let stopsWrites = true;
    app.client = (app.client as typeof base).$extends({
        query: {
            async $allOperations({ model, operation, args, query }) {
                if (!WRITES.test(operation)) return query(args);
                if (isBookkeeping(model, args)) return null;
                traces.getStore()?.writes.push(`${model ?? "raw"}.${operation}`);
                if (!stopsWrites) return query(args);
                throw new Error(`write stopped: ${model ?? "raw"}.${operation}`);
            },
        },
    });
    const openNetwork = closeNetwork(app);

    let stored = "";
    /**
     * Gives the probe exactly these rights, in the group of the tenant and in the platform group.
     * For All tenants the platform group gives the rights in the tenants too.
     */
    const give = async (held: readonly string[], inAllTenants: boolean) => {
        const permissions = JSON.stringify(held);
        const given = `${inAllTenants} ${permissions}`;
        if (given === stored) return;
        const platform = ofPlatform(held);
        await base.group.updateMany({ where: { id: { in: ["probe-acme", "probe-home"] } }, data: { permissions } });
        await base.platformGroup.update({ where: { id: PROBE }, data: { platformPermissions: JSON.stringify(platform), tenantPermissions: inAllTenants ? JSON.stringify(held.filter((permission) => !platform.includes(permission))) : "[]" } });
        await base.user.update({ where: { id: PROBE }, data: { platformGroupId: inAllTenants || platform.length > 0 ? PROBE : null } });
        await base.apiKey.updateMany({ where: { id: { in: [keys.apiKey.id, keys.homeApiKey.id] } }, data: { permissions } });
        stored = given;
    };

    return {
        async call(entry, input, caller, held) {
            const inAllTenants = caller === "allTenants" || caller === "groupAllTenants";
            await give(held, caller === "groupAllTenants");
            const userId = caller === "session" || caller === "groupAllTenants" ? PROBE : ROOT;
            const signedIn = caller === "session" || caller === "platformAdmin" || inAllTenants;
            const activeTenantId = inAllTenants ? ALL_TENANTS : input.worksIn ?? "acme";
            app.headers = new Headers({
                "user-agent": "permissions",
                ...(signedIn ? { cookie: `better-auth.session_token=${userId}` } : {}),
                ...(caller === "apiKey" || caller === "homeApiKey" ? { authorization: `Bearer ${keys[caller].rawKey}` } : {}),
            });
            app.session = signedIn ? {
                user: { id: userId, name: userId, email: `${userId}@acme.example`, emailVerified: true, createdAt: NOW, updatedAt: NOW },
                session: { id: `${userId}-session`, userId, token: userId, activeTenantId, createdAt: new Date(), updatedAt: NOW, expiresAt: new Date(Date.now() + 3_600_000) },
            } : null;
            const keyId = caller === "apiKey" || caller === "homeApiKey" ? keys[caller].id : undefined;
            const who: Who = { userId: keyId ? PROBE : userId, tenantId: caller === "homeApiKey" ? HOME_TENANT_ID : input.worksIn ?? "acme", ...(keyId ? { apiKeyId: keyId } : {}) };
            const trace: Trace = { refusals: [], writes: [], outside: [], errors: [] };
            const fetched = app.fetched.length;
            const spawned = app.spawned.length;
            const answer = await traces.run(trace, () => run(entry, input, app.headers, who));
            trace.outside.push(...app.fetched.slice(fetched), ...app.spawned.slice(spawned));
            return { ...answer, ...trace };
        },
        letWritesThrough() { stopsWrites = false; },
        async close() {
            openNetwork();
            await db.close();
            vi.unstubAllEnvs();
            rmSync(folder, { recursive: true, force: true });
        },
    };
}

/** Every right a group or a platform group gives. */
export const GIVEN = EVERY_PERMISSION.filter((permission) => permission !== "platform-sign-in:write");
