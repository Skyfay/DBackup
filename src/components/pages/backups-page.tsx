"use client";

import { Suspense } from "react";
import { StorageClient } from "@/components/dashboard/storage/storage-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { backupsPage } from "@/server/pages/backups";
import { BackupsLoading } from "./loading";

export function BackupsPage() {
    return (
        <DashboardPage<typeof backupsPage> name="backups" loading={<BackupsLoading />}>
            {(props) => (
                <>
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Backups</h1>
                    <Suspense>
                        <StorageClient {...props} />
                    </Suspense>
                </>
            )}
        </DashboardPage>
    );
}
