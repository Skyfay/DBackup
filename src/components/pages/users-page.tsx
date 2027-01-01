"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { UsersClient } from "@/components/dashboard/users/users-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import { useCan } from "@/components/permissions/permissions-context";
import { useSeveralTenants } from "@/components/tenant/tenant-view";
import { PERMISSIONS } from "@/lib/auth/permissions";
import type { usersPage } from "@/server/pages/users";
import { UsersLoading } from "./loading";

/**
 * Users & Groups under Administration: the members of the open tenant with how they sign in, its
 * groups, its API keys and its audit log, and with one tenant the ways to sign in. With more than
 * one tenant the sign-in providers and every account of the instance are under Platform.
 */
export function UsersPage() {
    const router = useRouter();
    const several = useSeveralTenants();
    const readsProviders = useCan(PERMISSIONS.PLATFORM.SIGN_IN_READ);
    const readsSettings = useCan(PERMISSIONS.SETTINGS.READ);
    // With more than one tenant the sign-in providers are the platform's, an old link to them lands there.
    const toProviders = useSearchParams().get("tab") === "sso" && several && (readsProviders || readsSettings);
    useEffect(() => {
        if (toProviders) router.replace("/dashboard/platform/users?tab=providers");
    }, [toProviders, router]);
    if (toProviders) return <UsersLoading />;

    return (
        // The tab and the record the address names open in the tenant picked, like the part of Settings.
        <DashboardPage<typeof usersPage> name="users" keeps={["tab", "open"]} loading={<UsersLoading />}>
            {(props) => (
                <div className="space-y-4 md:space-y-6">
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Users & Groups</h1>
                    <Suspense fallback={null}>
                        <UsersClient {...props} />
                    </Suspense>
                </div>
            )}
        </DashboardPage>
    );
}
