import { defineConfig } from 'vitepress'
import { tabsMarkdownPlugin } from 'vitepress-plugin-tabs'

// https://vitepress.dev/reference/site-config
export default defineConfig({
  title: "DBackup | Docs",
  description: "Self-hosted backup automation for databases and files with encryption, compression, and retention policies",
  lang: 'en-US',
  cleanUrls: true, // Remove .html from URLs for better SEO
  lastUpdated: true, // Show last updated timestamp (uses git commit timestamps)
  srcExclude: ['CLAUDE.md'], // Contributor guide, not a published docs page
  sitemap: {
    hostname: 'https://docs.dbackup.app'
  },
  ignoreDeadLinks: [
    /localhost/
  ],
  markdown: {
    config(md) {
      md.use(tabsMarkdownPlugin)
    }
  },
  head: [
    // Favicons - Multiple sizes for best compatibility
    ['link', { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/favicon/favicon-16x16.png' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon/favicon-32x32.png' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '64x64', href: '/favicon/favicon-64x64.png' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '128x128', href: '/favicon/favicon-128x128.png' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '256x256', href: '/favicon/favicon-256x256.png' }],
    ['link', { rel: 'apple-touch-icon', sizes: '180x180', href: '/favicon/favicon-256x256.png' }], // iOS uses closest size
    // SEO Meta Tags
    ['meta', { name: 'keywords', content: 'database backup, file backup, folder backup, incremental backup, mysql backup, postgresql backup, mongodb backup, automated backup, encryption, compression, self-hosted, docker' }],
    ['meta', { name: 'author', content: 'Skyfay' }],
    ['meta', { name: 'robots', content: 'index, follow' }],
    // Open Graph / Facebook
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:url', content: 'https://docs.dbackup.app' }],
    ['meta', { property: 'og:title', content: 'DBackup - Database & File Backup Automation' }],
    ['meta', { property: 'og:description', content: 'Self-hosted backup automation for databases and files with encryption, compression, and retention policies for MySQL, PostgreSQL, MongoDB, directories, and more.' }],
    ['meta', { property: 'og:image', content: 'https://docs.dbackup.app/overview.png' }],
    // Twitter Card
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:url', content: 'https://docs.dbackup.app' }],
    ['meta', { name: 'twitter:title', content: 'DBackup - Database & File Backup Automation' }],
    ['meta', { name: 'twitter:description', content: 'Self-hosted backup automation for databases and files with encryption, compression, and retention policies.' }],
    // Structured Data (JSON-LD)
    ['script', { type: 'application/ld+json' }, JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      'name': 'DBackup',
      'description': 'Self-hosted backup automation for databases and files with encryption, compression, and retention policies',
      'applicationCategory': 'DeveloperApplication',
      'operatingSystem': 'Docker, Linux',
      'offers': {
        '@type': 'Offer',
        'price': '0',
        'priceCurrency': 'USD'
      },
    })]
  ],
  themeConfig: {
    // https://vitepress.dev/reference/default-theme-config
    logo: '/logo.svg',

    // Format last updated date in European format (DD.MM.YYYY HH:MM)
    // Uses de-CH locale for date formatting while site remains en-US
    lastUpdated: {
      text: 'Last updated',
      formatOptions: {
        dateStyle: 'short',
        timeStyle: 'short'
      }
    },

    nav: [
      { text: 'Home', link: '/' },
      { text: 'User Guide', link: '/user-guide/getting-started' },
      { text: 'Developer Guide', link: '/developer-guide/' },
      { text: 'API Reference', link: 'https://api.dbackup.app' },
      {
        text: 'Resources',
        items: [
          { text: 'Screenshots', link: '/screenshots' },
          { text: 'Changelog', link: '/changelog' },
          { text: 'Roadmap', link: 'https://dbackup.app/roadmap' },
          { text: 'GitHub', link: 'https://github.com/Skyfay/DBackup' }
        ]
      }
    ],

    sidebar: {
      '/user-guide/': [
        {
          text: 'Getting Started',
          items: [
            { text: 'Introduction', link: '/user-guide/getting-started' },
            { text: 'Installation', link: '/user-guide/installation' },
            { text: 'Updating to 5.0', link: '/user-guide/updating-to-5' },
            { text: 'First Steps', link: '/user-guide/first-steps' }
          ]
        },
        {
          text: 'Database Sources',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/user-guide/sources/' },
            { text: 'MySQL / MariaDB', link: '/user-guide/sources/mysql' },
            { text: 'PostgreSQL', link: '/user-guide/sources/postgresql' },
            { text: 'MongoDB', link: '/user-guide/sources/mongodb' },
            { text: 'Redis', link: '/user-guide/sources/redis' },
            { text: 'Valkey', link: '/user-guide/sources/valkey' },
            { text: 'SQLite', link: '/user-guide/sources/sqlite' },
            { text: 'Microsoft SQL Server', link: '/user-guide/sources/mssql' },
            { text: 'Azure SQL Database', link: '/user-guide/sources/azure-sql' },
            { text: 'Cloudflare D1', link: '/user-guide/sources/cloudflare-d1' },
            { text: 'Firebird', link: '/user-guide/sources/firebird' }
          ]
        },
        {
          text: 'Directory Sources',
          collapsed: false,
          items: [
            { text: 'Docker Volumes', link: '/user-guide/sources/docker-volumes' }
          ]
        },
        {
          text: 'Storage Destinations',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/user-guide/destinations/' },
            { text: 'Local Filesystem', link: '/user-guide/destinations/local' },
            { text: 'Amazon S3', link: '/user-guide/destinations/s3-aws' },
            { text: 'S3 Compatible', link: '/user-guide/destinations/s3-generic' },
            { text: 'Cloudflare R2', link: '/user-guide/destinations/s3-r2' },
            { text: 'Hetzner Object Storage', link: '/user-guide/destinations/s3-hetzner' },
            { text: 'SFTP', link: '/user-guide/destinations/sftp' },
            { text: 'SMB / Samba', link: '/user-guide/destinations/smb' },
            { text: 'WebDAV', link: '/user-guide/destinations/webdav' },
            { text: 'FTP / FTPS', link: '/user-guide/destinations/ftp' },
            { text: 'Rsync (SSH)', link: '/user-guide/destinations/rsync' },
            { text: 'Google Drive', link: '/user-guide/destinations/google-drive' },
            { text: 'Dropbox', link: '/user-guide/destinations/dropbox' },
            { text: 'Microsoft OneDrive', link: '/user-guide/destinations/onedrive' }
          ]
        },
        {
          text: 'Notification Channels',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/user-guide/notifications/' },
            { text: 'Discord', link: '/user-guide/notifications/discord' },
            { text: 'Slack', link: '/user-guide/notifications/slack' },
            { text: 'Microsoft Teams', link: '/user-guide/notifications/teams' },
            { text: 'Gotify', link: '/user-guide/notifications/gotify' },
            { text: 'ntfy', link: '/user-guide/notifications/ntfy' },
            { text: 'Pushover', link: '/user-guide/notifications/pushover' },
            { text: 'Generic Webhook', link: '/user-guide/notifications/generic-webhook' },
            { text: 'Telegram', link: '/user-guide/notifications/telegram' },
            { text: 'SMS (Twilio)', link: '/user-guide/notifications/twilio-sms' },
            { text: 'Email (SMTP)', link: '/user-guide/notifications/email' }
          ]
        },
        {
          text: 'Backup Jobs',
          collapsed: false,
          items: [
            { text: 'Creating Jobs', link: '/user-guide/jobs/' },
            { text: 'Scheduling', link: '/user-guide/jobs/scheduling' },
            { text: 'Retention Policies', link: '/user-guide/jobs/retention' }
          ]
        },
        {
          text: 'Security',
          collapsed: false,
          items: [
            { text: 'Encryption Key', link: '/user-guide/security/encryption-key' },
            { text: 'Encryption Vault', link: '/user-guide/security/encryption' },
            { text: 'Credential Profiles', link: '/user-guide/security/credential-profiles' },
            { text: 'Compression', link: '/user-guide/security/compression' },
            { text: 'Recovery Kit', link: '/user-guide/security/recovery-kit' }
          ]
        },
        {
          text: 'Features',
          collapsed: false,
          items: [
            { text: 'File & Folder Backups', link: '/user-guide/features/file-backups' },
            { text: 'Backup Modes', link: '/user-guide/features/backup-modes' },
            { text: 'Backups', link: '/user-guide/features/backups' },
            { text: 'Database Explorer', link: '/user-guide/features/database-explorer' },
            { text: 'History', link: '/user-guide/features/history' },
            { text: 'Backup Verification', link: '/user-guide/features/backup-verification' },
            { text: 'Restore', link: '/user-guide/features/restore' },
            { text: 'Notifications', link: '/user-guide/features/notifications' },
            { text: 'System Backup', link: '/user-guide/features/system-backup' },
            { text: 'Profile', link: '/user-guide/features/profile-settings' },
            { text: 'Timezones', link: '/user-guide/features/timezones' },
            { text: 'Rate Limits', link: '/user-guide/features/rate-limits' },
            { text: 'API Keys', link: '/user-guide/features/api-keys' },
            { text: 'Webhook Triggers', link: '/user-guide/features/webhook-triggers' },
            { text: 'API Reference', link: '/user-guide/features/api-reference' }
          ]
        },
        {
          text: 'Administration',
          collapsed: false,
          items: [
            { text: 'User Management', link: '/user-guide/admin/users' },
            { text: 'Groups & Permissions', link: '/user-guide/admin/permissions' },
            { text: 'Tenants', link: '/user-guide/admin/tenants' },
            { text: 'Shared Databases', link: '/user-guide/admin/shared-databases' },
            { text: 'Shared Destinations and Channels', link: '/user-guide/admin/shared-connections' },
            { text: 'Audit Log', link: '/user-guide/admin/audit-log' },
            { text: 'SSO / OIDC', link: '/user-guide/admin/sso' },
            { text: 'Settings & System Tasks', link: '/user-guide/admin/settings' },
            { text: 'Data Retention & Database', link: '/user-guide/admin/data-retention' },
            { text: 'Recently Deleted', link: '/user-guide/admin/recently-deleted' },
            { text: 'Templates', link: '/user-guide/features/templates' }
          ]
        }
      ],
      '/developer-guide/': [
        {
          text: 'Introduction',
          items: [
            { text: 'Overview', link: '/developer-guide/' },
            { text: 'Architecture', link: '/developer-guide/architecture' },
            { text: 'Project Setup', link: '/developer-guide/setup' }
          ]
        },
        {
          text: 'Core Concepts',
          collapsed: false,
          items: [
            { text: 'Service Layer', link: '/developer-guide/core/services' },
            { text: 'Adapter System', link: '/developer-guide/core/adapters' },
            { text: 'Runner Pipeline', link: '/developer-guide/core/runner' },
            { text: 'Logging System', link: '/developer-guide/core/logging' },
            { text: 'Icon System', link: '/developer-guide/core/icons' },
            { text: 'Task Colors', link: '/developer-guide/core/colors' },
            { text: 'Download Tokens', link: '/developer-guide/core/download-tokens' },
            { text: 'The Server', link: '/developer-guide/core/server' },
            { text: 'Rate Limiting', link: '/developer-guide/core/rate-limiting' },
            { text: 'Update Service', link: '/developer-guide/core/updates' },
            { text: 'Storage List Cache', link: '/developer-guide/core/storage-cache' },
            { text: 'Integrity Checks', link: '/developer-guide/core/integrity' },
            { text: 'Storage Alerts', link: '/developer-guide/core/storage-alerts' }
          ]
        },
        {
          text: 'Adapter Development',
          collapsed: false,
          items: [
            { text: 'Database Adapters', link: '/developer-guide/adapters/database' },
            { text: 'Storage Adapters', link: '/developer-guide/adapters/storage' },
            { text: 'Notification Adapters', link: '/developer-guide/adapters/notification' }
          ]
        },
        {
          text: 'Advanced Topics',
          collapsed: false,
          items: [
            { text: 'Authentication', link: '/developer-guide/advanced/auth' },
            { text: 'API Keys & Webhooks', link: '/developer-guide/advanced/api-keys' },
            { text: 'SSO / OIDC', link: '/developer-guide/advanced/sso' },
            { text: 'Permission System (RBAC)', link: '/developer-guide/advanced/permissions' },
            { text: 'Tenants', link: '/developer-guide/advanced/tenants' },
            { text: 'Audit Logging', link: '/developer-guide/advanced/audit' },
            { text: 'Encryption Pipeline', link: '/developer-guide/advanced/encryption' },
            { text: 'Retention System', link: '/developer-guide/advanced/retention' },
            { text: 'Healthcheck System', link: '/developer-guide/advanced/healthcheck' },
            { text: 'Credential Profiles', link: '/developer-guide/advanced/credential-profiles' },
            { text: 'Config Backup (Meta)', link: '/developer-guide/advanced/config-backup' }
          ]
        },
        {
          text: 'Reference',
          collapsed: false,
          items: [
            { text: 'Environment Variables', link: '/developer-guide/reference/environment' },
            { text: 'Archive Format', link: '/developer-guide/reference/archive-format' },
            { text: 'Older Backup Formats', link: '/developer-guide/reference/legacy-backup-formats' },
            { text: 'Database Schema', link: '/developer-guide/reference/schema' },
            { text: 'Supported Versions', link: '/developer-guide/reference/versions' },
            { text: 'Testing Guide', link: '/developer-guide/reference/testing' },
            { text: 'Dev Lab', link: '/developer-guide/reference/dev-lab' }
          ]
        }
      ]
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/Skyfay/DBackup' },
      { icon: 'discord', link: 'https://dc.skyfay.ch' }
    ],

    footer: {
      message: 'Released under the GNU General Public License. | <a href="https://skyfay.ch/privacy" target="_blank" rel="noopener noreferrer">Privacy</a> · <a href="https://skyfay.ch/legal" target="_blank" rel="noopener noreferrer">Legal Notice</a>',
      copyright: 'Copyright © 2026 DBackup'
    },

    search: {
      provider: 'local'
    },

    editLink: {
      pattern: 'https://github.com/Skyfay/DBackup/edit/main/docs/:path',
      text: 'Edit this page on GitHub'
    }
  },

  vite: {
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              return 'vendor'
            }
          }
        }
      }
    }
  }
})
