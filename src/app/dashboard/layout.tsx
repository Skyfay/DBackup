import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { getViewer } from "@/lib/auth/access-control";
import { usesAppleKeys } from "@/lib/core/keyboard";
import { dashboardShell } from "@/server/pages/shell";

/** The frame of the dashboard, sent with the document. From then on the browser keeps it up to date. */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
    const viewer = await getViewer();
    if (!viewer) redirect("/");

    const [shell, cookieStore, requestHeaders] = await Promise.all([dashboardShell(viewer), cookies(), headers()]);
    return (
        <DashboardShell
            initial={shell}
            // Written by SidebarProvider in ui/sidebar.tsx. Reading it here renders a collapsed sidebar collapsed from the first paint.
            sidebarOpen={cookieStore.get("dbackup_sidebar_state")?.value !== "false"}
            apple={usesAppleKeys(requestHeaders)}
        >
            {children}
        </DashboardShell>
    );
}
