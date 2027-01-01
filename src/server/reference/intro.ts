/** What stands at the top of the API reference, and the groups its routes are in. */

export const INTRO = {
    info: {
        title: "DBackup API",
        description: `
            REST API for DBackup - a self-hosted database backup automation platform with encryption, compression, and smart retention.

            ## Authentication

            DBackup supports two authentication methods:

            - **Session Authentication** - Used automatically when logged in via the web UI. Session cookies are sent with each request.
            - **API Key Authentication** - For scripts, CI/CD pipelines, and external integrations. Create an API key under **Access Management → API Keys**.

            > API keys do not inherit the rights of a platform admin. Only explicitly assigned permissions are available, and a key reads and changes only the tenant it was made in.

            ## API Keys and Tenants

            A key acts in the tenant it was made in, whichever tenant its owner opens in the browser later. It never gets more than its owner may in that tenant, checked at every request, and of the rights of the platform only these, while its owner holds them:

            - \`platform-tenants:*\` and \`platform-accounts:*\` in a key of the **home tenant**, for the routes under \`/tenants\`. What such a key manages is what its owner reaches: every tenant for a platform admin and a platform group of all tenants, the tenants of the platform group otherwise. Any other tenant reads as \`404\`.
            - \`platform-sharing:*\` in a key of a tenant that **shares with customers**, for \`/adapters/{id}/database-assignments\` and \`/adapters/{id}/share\`, toward the tenants its owner reaches.

            A key of a customer never carries a right of the platform, whatever it stores. It manages the members and invitations of its own tenant with \`users:read\` and \`users:write\`. A key never acts as a platform admin, also when its owner is one.

            A few routes answer a signed-in person only and refuse every API key with \`403\`: the routes under \`/platform\`, \`GET /sso-providers\`, the configuration restore under \`/settings/config-backup/restore\` and the download of the database.

            ## Permissions

            A key holds the permissions picked for it, out of what its owner may in its tenant:

            | Area | Permissions |
            |---|---|
            | Jobs | \`jobs:read\`, \`jobs:write\`, \`jobs:execute\` |
            | Database sources | \`sources:view\`, \`sources:read\`, \`sources:write\` |
            | Destinations | \`destinations:read\`, \`destinations:write\` |
            | Backups in the Storage Explorer | \`storage:read\`, \`storage:download\`, \`storage:restore\`, \`storage:delete\` |
            | History, Dashboard, Audit log | \`history:read\`, \`dashboard:read\`, \`audit:read\` |
            | Notification channels | \`notifications:read\`, \`notifications:write\` |
            | Vault and saved logins | \`vault:read\`, \`vault:write\`, \`credentials:read\`, \`credentials:write\`, \`credentials:delete\`, \`credentials:reveal\` |
            | Users, groups, API keys, templates | \`users:read\`, \`users:write\`, \`groups:read\`, \`groups:write\`, \`api-keys:read\`, \`api-keys:write\`, \`templates:read\`, \`templates:write\` |
            | Settings of the instance | \`settings:read\`, \`settings:write\`, which count only from the group of the owner in the home tenant |
            | Settings of the tenant | \`tenant-settings:read\`, \`tenant-settings:write\`: the name, logo and notifications of the tenant, and Recently deleted, where a delete that skips it needs \`tenant-settings:write\` |
            | Sharing with customers | \`platform-sharing:read\`, \`platform-sharing:write\`, in a tenant that shares with customers |
            | Tenants, their members and invitations | \`platform-tenants:read\`, \`platform-tenants:write\`, in the home tenant |
            | Accounts of the platform | \`platform-accounts:read\`, \`platform-accounts:write\`, in the home tenant |

            ## Rate Limits

            | Request Type | Default Limit |
            |---|---|
            | Authentication (login, etc.) | 5/min per IP |
            | GET requests | 100/min per IP |
            | POST / PUT / DELETE | 20/min per IP |

            A request beyond them answers \`429\` with the plain text \`Too Many Requests\`. Rate limits are configurable in Settings → Rate Limits.
        `,
        license: { name: "GPL-3.0", url: "https://www.gnu.org/licenses/gpl-3.0.html" },
    },
    externalDocs: { description: "DBackup Support", url: "https://docs.dbackup.app/#community-support" },
    servers: [{
        url: "{protocol}://{host}/api",
        description: "DBackup Instance",
        variables: { protocol: { default: "https", enum: ["http", "https"] }, host: { default: "your-dbackup-instance.com" } },
    }],
    security: [{ BearerAuth: [] }, { SessionAuth: [] }],
};

/** The groups, in the order the reference shows them. */
export const TAGS = {
    Jobs: "Manage backup jobs - CRUD operations and manual triggers",
    Executions: "Poll execution status for running or completed backups/restores",
    History: "View execution history and notification logs",
    Dashboard: "Dashboard summary and calendar heatmap data",
    Search: "Find any record by its name, limited to what the caller may open",
    "Database Explorer": "Every database of every database connection, with the jobs that back it up",
    Adapters: "Manage database sources, storage destinations, and notification channels",
    "Connection Testing": "Test adapter connections and discover databases",
    "Storage Explorer": "Browse, download, delete, and restore backup files",
    Vault: "Encryption profiles, credential profiles, and recovery kits",
    Settings: "System tasks and configuration",
    Tenants: "The tenants with their settings, members and invitations, for whoever manages the tenants and a key of the home tenant, and the logo of a tenant",
    "Users & Groups": "The people and groups of the tenant of the request, and the sign-in providers",
    Platform: "Every account and group of the instance, for a signed-in person who may see the accounts of the platform. Never for an API key",
    "Sign-in": "What the login page asks before anyone is signed in",
    Health: "Health check endpoint (public)",
} as const;

/** How a request says who it comes from. */
export const SECURITY = {
    BearerAuth: {
        type: "http",
        scheme: "bearer",
        description: "API Key authentication. Create an API key under **Access Management → API Keys**.\n\nFormat: `dbackup_xxxxxxxx`",
    },
    SessionAuth: { type: "apiKey", in: "cookie", name: "better-auth.session_token", description: "Session cookie (browser login)" },
};
