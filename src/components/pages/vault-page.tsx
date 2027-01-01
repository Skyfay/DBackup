"use client";

import { Suspense } from "react";
import { VaultClient } from "@/components/dashboard/vault/vault-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { vaultPage } from "@/server/pages/vault";
import { VaultLoading } from "./loading";

/** The Vault: the credential profiles connections log in with, and the keys backups are encrypted with. */
export function VaultPage() {
    return (
        <DashboardPage<typeof vaultPage> name="vault" loading={<VaultLoading />}>
            {(props) => (
                <div className="space-y-4 md:space-y-6">
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Vault</h1>
                    <Suspense fallback={null}>
                        <VaultClient {...props} />
                    </Suspense>
                </div>
            )}
        </DashboardPage>
    );
}
