/**
 * The addresses of the pages with the name of their browser tab, and the addresses pages had before.
 * The server answers them with a document, the browser opens them from there on, both by this list.
 */

const DASHBOARD_TITLES = {
    "/dashboard": "Overview",
    "/dashboard/backups": "Backups",
    "/dashboard/backups/restore": "Restore",
    "/dashboard/connections": "Connections",
    "/dashboard/explorer": "Database Explorer",
    "/dashboard/explorer/database": "Database",
    "/dashboard/explorer/server": "Server",
    "/dashboard/history": "History",
    "/dashboard/history/run": "Run",
    "/dashboard/jobs": "Jobs",
    "/dashboard/platform/settings": "Platform settings",
    "/dashboard/platform/tenants": "Tenants",
    "/dashboard/platform/users": "Users & Groups of the platform",
    "/dashboard/profile": "Profile",
    "/dashboard/settings": "Settings",
    "/dashboard/setup": "Quick Setup",
    "/dashboard/templates": "Templates",
    "/dashboard/users": "Users & Groups",
    "/dashboard/vault": "Vault",
} as const;

export type DashboardPath = keyof typeof DASHBOARD_TITLES;

export const DASHBOARD_PATHS = Object.keys(DASHBOARD_TITLES) as DashboardPath[];

const TITLES: ReadonlyMap<string, string> = new Map(Object.entries({
    ...DASHBOARD_TITLES,
    "/invite": "Invitation",
    "/docs/api": "API Reference - DBackup",
}));

/**
 * The name of the browser tab. A page names itself first, like "Jobs | Home lab", so tabs and
 * bookmarks tell the pages apart. The login page and an address no page has name the instance alone.
 */
export function documentTitle(path: string, instanceName?: string | null): string {
    const page = TITLES.get(path);
    if (page) return `${page} | ${instanceName || "DBackup"}`;
    return instanceName ? `DBackup | ${instanceName}` : "DBackup";
}

interface Move {
    to: string;
    /** Whether a browser may remember it. Not for an address that was never part of a release. */
    permanent: boolean;
}

/** Bookmarks, links and notifications that still point at an old address arrive at the new one. */
const MOVES: Record<string, Move> = {
    "/dashboard/storage": { to: "/dashboard/backups", permanent: true },
    "/dashboard/storage/restore": { to: "/dashboard/backups/restore", permanent: true },
    "/dashboard/sources": { to: "/dashboard/connections?tab=databases", permanent: true },
    "/dashboard/destinations": { to: "/dashboard/connections?tab=destinations", permanent: true },
    "/dashboard/notifications": { to: "/dashboard/connections?tab=notifications", permanent: true },
    "/dashboard/shared": { to: "/dashboard/backups?tab=shared", permanent: false },
    "/dashboard/recently-deleted": { to: "/dashboard/settings?part=recently-deleted", permanent: false },
};

/** Where a page moved, with what the old address asked for, like its filters. Null for any other address. */
export function movedPage(path: string, query: string): Move | null {
    const move = Object.hasOwn(MOVES, path) ? MOVES[path] : undefined;
    if (!move) return null;
    const [address, own] = move.to.split("?");
    const merged = new URLSearchParams(query);
    for (const [name, value] of new URLSearchParams(own)) merged.set(name, value);
    return { to: merged.size > 0 ? `${address}?${merged}` : address, permanent: move.permanent };
}
