import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { logger } from "@/lib/logging/logger";
import { wrapError } from "@/lib/logging/errors";
import { refusalStatus } from "@/lib/server/permission-refusal";
import { AllowancesSchema, NetworkSchema, OnDemandPerDaySchema, TenantNameSchema } from "@/lib/tenant/tenant-schemas";
import {
    createTenantAs, deleteTenantAs, renameTenantAs, routeActor, setTenantAllowancesAs, setTenantNetworkAs, setTenantOnDemandAs, setTenantSharingAs, tenantFor, TenantNotEmptyError, tenantsFor,
} from "@/services/tenant/tenant-admin";
import { apiRoute, firstIssue, refuse } from "../api-route";

const FAILED = "The tenant could not be changed";

const log = logger.child({ route: "tenants" });

const CreateSchema = z.object({
    name: TenantNameSchema,
    /** A tenant of the MSP whose servers, destinations and channels go to customers. */
    sharesWithCustomers: z.boolean().optional(),
});

/** The settings of the Edit dialog of a tenant, any of them, saved in this order. */
const PatchSchema = z.object({
    name: TenantNameSchema.optional(),
    sharesWithCustomers: z.boolean().optional(),
    allowances: AllowancesSchema.optional(),
    onDemandPerDay: OnDemandPerDaySchema.optional(),
    network: NetworkSchema.optional(),
}).strict();

/** The tenants as Platform > Tenants manages them, for whoever looks after them. */
export function tenantRoutes(app: FastifyInstance): void {
    /**
     * The tenants the caller looks after with the fields of Platform > Tenants: every tenant for a
     * platform admin, the tenants of the platform group otherwise, also for the key of either, which
     * a key carries only when it was made in the home tenant.
     */
    apiRoute(app, {
        method: "GET",
        url: "/api/tenants",
        requires: PERMISSIONS.PLATFORM.TENANTS_READ,
        failure: "The tenants could not be read",
        handler: async ({ ctx }) => Response.json({ success: true, data: await tenantsFor(await routeActor(ctx)) }),
    });

    /**
     * Creates a tenant with the built-in templates and groups, for a platform admin or someone whose
     * platform group reaches every tenant, since a group of some tenants would never reach the new one.
     */
    apiRoute(app, {
        method: "POST",
        url: "/api/tenants",
        requires: PERMISSIONS.PLATFORM.TENANTS_WRITE,
        body: CreateSchema,
        invalid: firstIssue,
        failure: "The tenant could not be created",
        handler: async ({ ctx, body }) => {
            const tenant = await createTenantAs(await routeActor(ctx), body.name, body.sharesWithCustomers ?? false);
            return Response.json({ success: true, data: tenant }, { status: 201 });
        },
    });

    /** One tenant the caller looks after. A tenant beyond the platform group of the caller reads as gone. */
    apiRoute(app, {
        method: "GET",
        url: "/api/tenants/:id",
        requires: PERMISSIONS.PLATFORM.TENANTS_READ,
        failure: "The tenant could not be read",
        handler: async ({ ctx, params }) => Response.json({ success: true, data: await tenantFor(await routeActor(ctx), params.id) }),
    });

    /**
     * Changes what the Edit dialog of a tenant changes: its name, whether it shares with customers,
     * what it adds itself, its backups on demand and its local network. Each field is saved on its
     * own, in the order of the schema, with the refusals of the dialog. The first refusal stops, and
     * `saved` names the fields saved before it.
     */
    apiRoute(app, {
        method: "PATCH",
        url: "/api/tenants/:id",
        requires: PERMISSIONS.PLATFORM.TENANTS_WRITE,
        body: PatchSchema,
        invalid: firstIssue,
        failure: FAILED,
        handler: async ({ ctx, params: { id }, body: patch }) => {
            if (Object.values(patch).every((value) => value === undefined)) return refuse(400, "Name at least one setting to change.");
            const saved: (keyof typeof patch)[] = [];
            try {
                const actor = await routeActor(ctx);
                // Whoever cannot see the tenant learns nothing of it, whatever they send.
                await tenantFor(actor, id);
                if (patch.name !== undefined) {
                    await renameTenantAs(actor, id, patch.name);
                    saved.push("name");
                }
                if (patch.sharesWithCustomers !== undefined) {
                    await setTenantSharingAs(actor, id, patch.sharesWithCustomers);
                    saved.push("sharesWithCustomers");
                }
                if (patch.allowances !== undefined) {
                    await setTenantAllowancesAs(actor, id, patch.allowances);
                    saved.push("allowances");
                }
                if (patch.onDemandPerDay !== undefined) {
                    await setTenantOnDemandAs(actor, id, patch.onDemandPerDay);
                    saved.push("onDemandPerDay");
                }
                if (patch.network !== undefined) {
                    await setTenantNetworkAs(actor, id, patch.network);
                    saved.push("network");
                }
                return Response.json({ success: true, data: { saved, tenant: await tenantFor(actor, id) } });
            } catch (error: unknown) {
                const status = refusalStatus(error);
                if (status) return Response.json({ success: false, error: (error as Error).message, message: (error as Error).message, data: { saved } }, { status });
                log.error("Changing a tenant failed", { tenantId: id }, wrapError(error));
                return Response.json({ success: false, error: FAILED, message: FAILED, data: { saved } }, { status: 500 });
            }
        },
    });

    /**
     * Deletes a tenant with everything it holds, like Delete on Platform > Tenants. The backups at its
     * destinations stay, and so do the accounts, which lose their membership there. A tenant that holds
     * anything needs `?confirmed=true`, and the answer without it lists what would go.
     */
    apiRoute(app, {
        method: "DELETE",
        url: "/api/tenants/:id",
        requires: PERMISSIONS.PLATFORM.TENANTS_WRITE,
        query: z.object({ confirmed: z.string().optional() }),
        failure: "The tenant could not be deleted",
        handler: async ({ ctx, params, query }) => {
            try {
                return Response.json({ success: true, data: await deleteTenantAs(await routeActor(ctx), params.id, query.confirmed === "true") });
            } catch (error: unknown) {
                if (error instanceof TenantNotEmptyError) return Response.json({ success: false, error: error.message, message: error.message, data: { contents: error.contents } }, { status: 409 });
                throw error;
            }
        },
    });
}
