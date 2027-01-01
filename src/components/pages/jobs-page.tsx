"use client";

import { JobsClient } from "@/components/dashboard/jobs/jobs-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { jobsPage } from "@/server/pages/jobs";
import { JobsLoading } from "./loading";

export function JobsPage() {
    return (
        <DashboardPage<typeof jobsPage> name="jobs" loading={<JobsLoading />}>
            {(props) => (
                <div className="space-y-4 md:space-y-6">
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Jobs</h1>
                    <JobsClient {...props} />
                </div>
            )}
        </DashboardPage>
    );
}
