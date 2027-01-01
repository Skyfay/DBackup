"use client";

import { Suspense } from "react";
import { PlatformUsersClient } from "@/components/dashboard/platform/platform-users-client";
import { TenantsClient } from "@/components/dashboard/tenants/tenants-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import { TenantNamesProvider } from "@/components/tenant/tenant-view";
import type { platformUsersPage, tenantsPage } from "@/server/pages/platform";
import { PlatformUsersLoading, TenantsLoading } from "./loading";

/** The tenants of this DBackup with what each holds, under Platform. */
export function TenantsPage() {
    return (
        <DashboardPage<typeof tenantsPage> name="platform-tenants" loading={<TenantsLoading />}>
            {(props) => (
                <>
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Tenants</h1>
                    <Suspense fallback={null}>
                        <TenantsClient {...props} />
                    </Suspense>
                </>
            )}
        </DashboardPage>
    );
}

/**
 * Users & Groups under Platform: every account of the instance once with its tenants, its group in
 * each and its platform group, the platform groups and the groups of every tenant, and the sign-in
 * providers.
 */
export function PlatformUsersPage() {
    return (
        <DashboardPage<typeof platformUsersPage> name="platform-users" loading={<PlatformUsersLoading />}>
            {({ tenantNames, ...props }) => (
                <div className="space-y-4 md:space-y-6">
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Users & Groups of the platform</h1>
                    <Suspense fallback={null}>
                        <TenantNamesProvider names={tenantNames}>
                            <PlatformUsersClient {...props} />
                        </TenantNamesProvider>
                    </Suspense>
                </div>
            )}
        </DashboardPage>
    );
}
