"use client";

import { ProfileClient } from "@/components/dashboard/profile/profile-client";
import { DashboardPage } from "@/components/layout/dashboard-page";
import type { profilePage } from "@/server/pages/profile";
import { ProfileLoading } from "./loading";

export function ProfilePage() {
    return (
        <DashboardPage<typeof profilePage> name="profile" loading={<ProfileLoading />}>
            {({ model }) => (
                <>
                    {/* The header bar already names the page in its breadcrumb. */}
                    <h1 className="sr-only">Profile</h1>
                    <ProfileClient model={model} />
                </>
            )}
        </DashboardPage>
    );
}
