"use client";

import { RestoreAllTenants } from "@/components/dashboard/storage/restore/restore-all-tenants";
import { RestoreClient } from "@/components/dashboard/storage/restore/restore-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { restorePage } from "@/server/pages/backups";
import { RestoreLoading } from "./loading";

export function RestorePage() {
    return (
        <DashboardPage<typeof restorePage> name="restore" loading={<RestoreLoading />}>
            {({ allTenants, ...access }) => (allTenants ? <RestoreAllTenants /> : <RestoreClient {...access} />)}
        </DashboardPage>
    );
}
