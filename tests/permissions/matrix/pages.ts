import { PERMISSIONS } from "@/lib/auth/permissions";
import { explain } from "./reasons";
import type { Area } from "./types";

const {
    API_KEYS, AUDIT, CREDENTIALS, DESTINATIONS, GROUPS, HISTORY, JOBS, NOTIFICATIONS, PLATFORM, SETTINGS, SOURCES, STORAGE, TEMPLATES, TENANT_SETTINGS,
    USERS, VAULT,
} = PERMISSIONS;

const CONTROLS = "shows its buttons";
const SETS_UP = "opens the Quick Setup together with the right to write the other parts";
const SHARING = "shows the card of the databases shared with tenants";

/** What the pages show. What those of the dashboard do, only the browser of someone signed in asks for, never an API key. */
export const pages: Area = {
    "GET /api/app/pages/login": { open: "the login page, which names the providers of the platform and nothing of a tenant" },
    "GET /api/app/pages/invitation": { open: "whoever holds the link of an invitation sees what it is for" },
    "GET /api/app/pages/shell": {
        self: "the frame of the dashboard, with the own rights and the tenants the person may open",
        also: { [PLATFORM.TENANTS_READ]: "offers Manage tenants", [PLATFORM.TENANTS_WRITE]: "offers New tenant" },
    },
    "GET /api/app/pages/overview": {
        self: "the state of the tenant without names of connections, which every page a person may not open leads to",
        also: {
            [PLATFORM.TENANTS_READ]: "shows the tenants in All tenants",
            ...explain("links to its page", HISTORY.READ, STORAGE.READ, JOBS.READ),
            ...explain(CONTROLS, JOBS.WRITE, JOBS.EXECUTE),
            ...explain(SETS_UP, SOURCES.WRITE, DESTINATIONS.WRITE),
        },
    },
    "GET /api/app/pages/jobs": {
        needs: [JOBS.READ],
        apiKey: false,
        also: { ...explain(CONTROLS, JOBS.WRITE, JOBS.EXECUTE), ...explain("links to its page", HISTORY.READ, STORAGE.READ), ...explain("names the keys a job can encrypt with", VAULT.READ, VAULT.WRITE) },
    },
    "GET /api/app/pages/connections": {
        self: "only says which lists the person may read, each loads on its own by its right",
        also: { ...explain("shows its list", SOURCES.VIEW, DESTINATIONS.READ, NOTIFICATIONS.READ), ...explain(SHARING, PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE) },
    },
    "GET /api/app/pages/backups": {
        self: "only says what the person may do with backups, the lists load on their own by their right",
        also: explain(CONTROLS, STORAGE.READ, STORAGE.DOWNLOAD, STORAGE.RESTORE, STORAGE.DELETE, VAULT.WRITE, HISTORY.READ, DESTINATIONS.WRITE, JOBS.EXECUTE),
    },
    "GET /api/app/pages/restore": {
        self: "only says what the person may do there, and leads back to the backups without the right to restore",
        also: explain(CONTROLS, STORAGE.RESTORE, STORAGE.DOWNLOAD, VAULT.WRITE),
    },
    "GET /api/app/pages/explorer": {
        needs: [SOURCES.VIEW],
        apiKey: false,
        also: explain(CONTROLS, STORAGE.READ, STORAGE.RESTORE, STORAGE.DOWNLOAD, STORAGE.DELETE, VAULT.WRITE, HISTORY.READ, JOBS.EXECUTE),
    },
    "GET /api/app/pages/explorer-database": { needs: [SOURCES.VIEW], apiKey: false, also: explain(CONTROLS, SOURCES.READ, STORAGE.READ) },
    "GET /api/app/pages/explorer-server": { needs: [SOURCES.VIEW], apiKey: false, also: { [STORAGE.READ]: CONTROLS, ...explain(SHARING, PLATFORM.SHARING_READ, PLATFORM.SHARING_WRITE) } },
    "GET /api/app/pages/history": {
        needs: [HISTORY.READ],
        apiKey: false,
        also: explain(CONTROLS, JOBS.EXECUTE, STORAGE.RESTORE, SETTINGS.WRITE, JOBS.READ, STORAGE.READ, SOURCES.VIEW, DESTINATIONS.READ, NOTIFICATIONS.READ),
    },
    "GET /api/app/pages/setup": {
        self: "names the keys of the tenant, only to whoever may create every required part",
        also: { ...explain(CONTROLS, VAULT.WRITE, VAULT.READ, NOTIFICATIONS.WRITE, JOBS.EXECUTE), ...explain(SETS_UP, SOURCES.WRITE, DESTINATIONS.WRITE, JOBS.WRITE) },
    },
    "GET /api/app/pages/templates": { needs: [TEMPLATES.READ], apiKey: false, also: { [TEMPLATES.WRITE]: CONTROLS } },
    "GET /api/app/pages/vault": {
        needs: [VAULT.READ],
        apiKey: false,
        also: explain(CONTROLS, VAULT.WRITE, CREDENTIALS.READ, CREDENTIALS.WRITE, CREDENTIALS.DELETE, CREDENTIALS.REVEAL),
    },
    "GET /api/app/pages/users": {
        self: "only says which tabs the person may open, and leads to the Overview without any",
        also: {
            ...explain("shows its tab", USERS.READ, GROUPS.READ, AUDIT.READ, API_KEYS.READ, PLATFORM.SIGN_IN_READ, SETTINGS.READ),
            ...explain(CONTROLS, USERS.WRITE, GROUPS.WRITE, API_KEYS.WRITE, HISTORY.READ, PLATFORM.SIGN_IN_WRITE),
        },
    },
    "GET /api/app/pages/profile": { self: "the own profile" },
    "GET /api/app/pages/settings": {
        self: "the settings of the open tenant, and leads to the Overview without the right to read them",
        also: explain(CONTROLS, TENANT_SETTINGS.READ, TENANT_SETTINGS.WRITE, NOTIFICATIONS.READ),
    },
    "GET /api/app/pages/platform-settings": {
        needs: [SETTINGS.READ],
        apiKey: false,
        also: explain(CONTROLS, SETTINGS.WRITE, TENANT_SETTINGS.READ, DESTINATIONS.READ, NOTIFICATIONS.READ),
    },
    "GET /api/app/pages/platform-tenants": { needs: [PLATFORM.TENANTS_READ], apiKey: false, also: { [PLATFORM.TENANTS_WRITE]: CONTROLS } },
    "GET /api/app/pages/platform-users": {
        needs: [[PLATFORM.ACCOUNTS_READ, PLATFORM.SIGN_IN_READ, SETTINGS.READ]],
        apiKey: false,
        also: explain(CONTROLS, PLATFORM.ACCOUNTS_WRITE, PLATFORM.SIGN_IN_WRITE),
    },
};
