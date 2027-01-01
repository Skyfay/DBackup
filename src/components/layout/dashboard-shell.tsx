"use client";

import { Fragment, Suspense, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { readPage, SHELL_KEY } from "@/client/pages";
import type { Sent } from "@/client/remote-actions";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { Header } from "@/components/layout/header";
import { PermissionsProvider } from "@/components/permissions/permissions-context";
import { TenantFromLink } from "@/components/tenant/tenant-from-link";
import { TenantViewProvider } from "@/components/tenant/tenant-view";
import { TrashDaysProvider } from "@/components/trash/trash-days";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TableDefaultsProvider } from "@/components/ui/table-defaults";
import type { dashboardShell } from "@/server/pages/shell";

type Shell = Sent<Awaited<ReturnType<typeof dashboardShell>>>;

interface DashboardShellProps {
    /** The frame as the server had it when it sent the document, so the first paint shows it whole. */
    initial: Shell;
    sidebarOpen: boolean;
    apple: boolean;
    children: React.ReactNode;
}

/** The frame of the dashboard: the sidebar, the header and what every page below them reads of the viewer. */
export function DashboardShell({ initial, sidebarOpen, apple, children }: DashboardShellProps) {
    const router = useRouter();
    const { data } = useQuery({
        queryKey: SHELL_KEY,
        queryFn: () => readPage<Shell>("shell"),
        initialData: { props: initial },
        gcTime: 0,
    });
    const signedOut = !data.props;
    useEffect(() => {
        if (signedOut) router.replace("/");
    }, [signedOut, router]);

    const shell = data.props ?? initial;
    const { view, update } = shell;
    return (
        <>
            {shell.taskColorCss && <style id="task-colors" dangerouslySetInnerHTML={{ __html: shell.taskColorCss }} />}
            {/* Lets a field deep inside a form leave out what the viewer may not do, like New, every
                table start with the rows per page and the row height of the viewer's profile, and every
                delete say how long Recently deleted keeps what it deletes. */}
            <PermissionsProvider permissions={shell.permissions}>
                <TenantViewProvider value={view}>
                {/* A link of a notification names the tenant of its record, which opens before the page looks for it. */}
                <Suspense fallback={null}><TenantFromLink /></Suspense>
                <TableDefaultsProvider defaults={shell.tableDefaults}>
                    <TrashDaysProvider days={shell.trashDays}>
                        {/* Clip, not hidden: a hidden box can still be scrolled by code. A screen-reader text, which is
                            absolutely placed, escapes the scroll area of the page and gives it room to scroll, so
                            scrollIntoView on details low on a short page pushed the header out and left the bottom empty. */}
                        <SidebarProvider defaultOpen={sidebarOpen} className="h-svh overflow-clip">
                            <AppSidebar
                                permissions={shell.permissions}
                                isPlatformAdmin={view.isPlatformAdmin}
                                currentVersion={update.current}
                                instanceName={shell.instanceName}
                                showQuickSetup={view.showQuickSetup}
                                ownDatabases={view.ownDatabases}
                                groupName={shell.groupName}
                                tenants={view.tenants}
                                activeTenantId={view.activeTenantId}
                                allTenants={view.allTenants}
                                tenantCount={view.tenantCount}
                                tenantAccess={shell.tenantAccess}
                            />
                            <SidebarInset className="min-w-0 overflow-clip bg-page">
                                <Header
                                    updateAvailable={update.available}
                                    currentVersion={update.current}
                                    latestVersion={update.latest}
                                    apple={apple}
                                    userId={shell.userId}
                                    tenantName={shell.tenantName}
                                />
                                {/* Radix wraps the page in a `display: table` div that grows with its widest child, so a
                                    wide table pushed the whole page past the right edge, clipped and not scrollable.
                                    Block keeps the page at the window's width, and a wide table scrolls inside its card. */}
                                <ScrollArea className="min-h-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:block!">
                                    <div className="p-4 md:p-6">
                                        <div className="mx-auto space-y-6">
                                            {/* A switch of the tenant mounts the page anew, so no list keeps what it loaded in the browser for the tenant before. */}
                                            <Fragment key={view.allTenants ? "*" : view.activeTenantId ?? "none"}>{children}</Fragment>
                                        </div>
                                    </div>
                                </ScrollArea>
                            </SidebarInset>
                        </SidebarProvider>
                    </TrashDaysProvider>
                </TableDefaultsProvider>
                </TenantViewProvider>
            </PermissionsProvider>
        </>
    );
}
