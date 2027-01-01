"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { platformSettingsRoute, settingsRoute, type SettingsRoute } from "@/components/dashboard/settings/settings-address";
import { SettingsClient } from "@/components/dashboard/settings/settings-client";
import { TenantSettingsClient } from "@/components/dashboard/tenant-settings/tenant-settings-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import { useSeveralTenants } from "@/components/tenant/tenant-view";
import type { platformSettingsPage, tenantSettingsPage } from "@/server/pages/settings";
import { SettingsLoading } from "./loading";

/**
 * Settings under Administration. With one tenant, every install before tenants, the settings of
 * the instance with Recently deleted. With more, the settings of the open tenant: its name and
 * logo, where its own events go and Recently deleted, while the instance's are Platform settings.
 * An old link to a part of the instance's lands there. All tenants asks for a tenant.
 */
export function SettingsPage() {
    const params = useSearchParams();
    const several = useSeveralTenants();
    return <SettingsAt route={settingsRoute({ several, part: params.get("part"), tab: params.get("tab"), query: params.toString() })} />;
}

/**
 * Platform settings: the settings of the instance, which count for every tenant, with more than
 * one tenant. With one they stay at Settings, where this address leads.
 */
export function PlatformSettingsPage() {
    const params = useSearchParams();
    const several = useSeveralTenants();
    return <SettingsAt route={platformSettingsRoute({ several, part: params.get("part"), query: params.toString() })} />;
}

function SettingsAt({ route }: { route: SettingsRoute }) {
    const router = useRouter();
    const to = route.kind === "redirect" ? route.to : null;
    useEffect(() => {
        if (to) router.replace(to);
    }, [to, router]);

    if (to) return <SettingsLoading />;
    return route.kind === "platform" ? <InstanceSettings /> : <TenantSettings />;
}

function InstanceSettings() {
    return (
        <DashboardPage<typeof platformSettingsPage> name="platform-settings" loading={<SettingsLoading />}>
            {({ model, viewerName, tenantCount }) => (
                <>
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">{tenantCount > 1 ? "Platform settings" : "Settings"}</h1>
                    <SettingsClient
                        model={model}
                        viewerName={viewerName}
                        note={tenantCount > 1 ? `These settings count for the whole instance, all ${tenantCount} tenants. Each tenant keeps its name, logo, notifications and Recently deleted under Settings in the tenant.` : undefined}
                    />
                </>
            )}
        </DashboardPage>
    );
}

function TenantSettings() {
    return (
        <DashboardPage<typeof tenantSettingsPage> name="settings" keeps={["part"]} loading={<SettingsLoading />}>
            {({ model }) => (
                <>
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Settings of {model.tenant.name}</h1>
                    <TenantSettingsClient model={model} />
                </>
            )}
        </DashboardPage>
    );
}
