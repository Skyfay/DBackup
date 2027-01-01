import type { Viewer } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { cancellableRunTypes } from "@/lib/auth/run-cancel-rule";

/** What the viewer may do with a run, on the History page and on the page of a run. */
export async function historyPage(viewer: Viewer) {
    const { permissions } = viewer;
    return {
        props: {
            access: {
                canExecute: permissions.includes(PERMISSIONS.JOBS.EXECUTE),
                cancels: cancellableRunTypes(viewer),
                canOpenJobs: permissions.includes(PERMISSIONS.JOBS.READ),
                canOpenBackups: permissions.includes(PERMISSIONS.STORAGE.READ),
                canOpenConnections: [PERMISSIONS.SOURCES.VIEW, PERMISSIONS.DESTINATIONS.READ, PERMISSIONS.NOTIFICATIONS.READ].some((right) => permissions.includes(right)),
            },
        },
    };
}
