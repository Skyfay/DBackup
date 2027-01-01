"use client";

import { SetupWizard } from "@/components/dashboard/setup/setup-wizard";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { setupPage } from "@/server/pages/setup";
import { SetupLoading } from "./loading";

export function SetupPage() {
    return (
        <DashboardPage<typeof setupPage> name="setup" loading={<SetupLoading />}>
            {(props) => <SetupWizard {...props} />}
        </DashboardPage>
    );
}
