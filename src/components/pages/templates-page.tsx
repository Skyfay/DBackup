"use client";

import { Suspense } from "react";
import { TemplatesClient } from "@/components/dashboard/templates/templates-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { templatesPage } from "@/server/pages/templates";
import { TemplatesLoading } from "./loading";

/** The Templates page: retention policies, file names, schedule presets, notifications and exclude patterns. */
export function TemplatesPage() {
    return (
        <DashboardPage<typeof templatesPage> name="templates" loading={<TemplatesLoading />}>
            {(props) => (
                <div className="space-y-4 md:space-y-6">
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Templates</h1>
                    <Suspense fallback={null}>
                        <TemplatesClient {...props} />
                    </Suspense>
                </div>
            )}
        </DashboardPage>
    );
}
