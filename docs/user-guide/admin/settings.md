# Settings

The Settings page holds what applies to the whole instance: its name and clock, the system tasks, the notifications, the records DBackup keeps of itself, the configuration backup, how people sign in and what a password needs. Looking at it needs `settings:read`, changing anything needs `settings:write`. With [tenants](/user-guide/admin/tenants), both count only from the group someone holds in the home tenant or from a platform group, since the settings apply to every tenant. They give no right to the keys, templates or other records of a tenant, and the parts that name one, like the destination and key of the configuration backup or the channels of the notifications, offer only those of the home tenant.

With one tenant the page sits under **Administration → Settings**. With more than one it moves to **Platform → Settings**, and **Administration → Settings** holds the [settings of the open tenant](#tenant-settings) instead.

::: info Recently deleted belongs to the tenant
With more than one tenant, Recently deleted is a part of the [tenant settings](#tenant-settings), since every tenant keeps its own. With one tenant it stays a part of this page.
:::

## The Page

The parts sit on the left in three groups, **System**, **Data** and **Security**. Beside each name stands its state when it has one, like how many notification events are on, the size of the database, a configuration backup that is **Off** or the days a certificate has left. A state in amber or red needs a look.

The search above the parts finds a setting by the start of its words, so `backup` finds **Include the history** of the configuration backup but not every mention of DBackup. The parts without a hit are dimmed, and a click on a hit opens its part and marks the setting for a moment. A system task or a notification event opens its Edit dialog right away.

Changes wait in a bar at the foot of the part, which names each change with its value before and after. **Save changes** saves the whole part, **Discard** goes back to what is saved. Leaving a part with changes that are not saved asks first.

On a phone the parts are a list with their state, and a part opens as a page of its own with an arrow back to the list.

Someone who may only read the settings sees every value and a line on top that says why nothing can be changed.

## General

| Setting | What it does | Default |
| :--- | :--- | :--- |
| **Name** | Shown on top of the sidebar and in the browser tab as `DBackup \| Name`. Empty shows DBackup alone. | Empty |
| **Time zone** | The clock of every schedule, of the file names and of the retention. The line below it says what 03:00 there is in UTC. | UTC |
| **Runs at the same time** | How many backups run at once, in every tenant together. A restore, an integrity check or a check of copies runs beside them and takes none of these runs. | 1 |
| **Fail a run that stops reporting after** | Fails a backup or restore that reports no progress for this long, so it gives its run back. **Never** turns it off. | 6 hours |
| **Fail a run that takes longer than** | Fails a backup that runs longer than this, also while it still reports progress, so one slow source cannot hold the runs of everyone else. A restore or an integrity check holds no run and is never cut short for its length. **No limit** turns it off. | 1 day |
| **Look for new versions** | Asks GitHub for the newest release, marks a new version with a blue dot on the right of the header and reports it once a day. Off, DBackup never asks. | On |
| **Show Quick Setup in the sidebar** | Keeps Quick Setup in the sidebar. It shows by itself while no database is set up. | Off |
| **Check healthy connections every** | How often the health check looks at a connection that passed its last check. One that failed is checked every minute until it answers again. A connection can set its own interval under **Health checks** in the **Behavior** part of its form. | 5 minutes |
| **From second** and **Until second** | The seconds of the minute the health checks start in. | 5 to 30 |
| **Spread the health checks over the minute** | Each connection is checked at a second of its own inside that window, the same every time. Off, every check starts at the full minute. | On |

Every health check of a connection over SSH logs in to that server. On a server with systemd each login starts the user manager of its account, which stops again about ten seconds after the login ends and takes along whatever it started meanwhile. Cron jobs start at second 0, so spreading the checks over the window keeps them apart from those logins. A longer interval means fewer logins in the log of the server. See [SSH Mode](/user-guide/sources/#ssh-mode) for the login to use.

See [Timezones](/user-guide/features/timezones) for how the time zone of the scheduler and the one of your profile work together.

## System Tasks

What DBackup does by itself, each on its own schedule in the time zone of General.

| Task | Schedule | On by default | Follows |
| :--- | :--- | :--- | :--- |
| **Health checks** | Every minute | Yes | **Check healthy connections every** under General |
| **Stuck run watchdog** | Every 5 minutes | Yes | **Fail a run that stops reporting after** and **Fail a run that takes longer than** under General |
| **Database versions** | Every hour | Yes | |
| **Storage statistics** | Every hour | Yes | |
| **Backups page cache** | Every hour | Yes | |
| **Clean old data** | Every day at 00:00 | Yes | |
| **Check for updates** | Every day at 00:00 | Yes | **Look for new versions** under General |
| **Full access permissions** | Every day at 00:00 | Yes | |
| **Configuration backup** | Every day at 03:00 | No | **Back up the configuration** under Configuration backup |
| **Integrity check** | Sundays at 04:00 | No | |
| **Optimize the database** | The 1st of the month at 05:00 | Yes | |

A task that follows a setting has one switch, the one of that setting. Switching the task off sets it off there too, and the other way round. Switching the stuck run watchdog on again brings back the timeout of 6 hours and the longest run of 1 day.

The list shows each schedule in words with the next run, and the last run with how long it took or what it did, like `2,418 removed` or `v3.4.0 is current`. A run that needs a look shows in amber, and **A problem** above the list shows only those tasks. The switch of a row turns a task on and off at once.

A click on a task opens its Edit dialog:

- **Run on the schedule** and **Run when DBackup starts**. A task set to run at start runs once, ten seconds after DBackup started, and only while it is on.
- **Schedule**, picked like the schedule of a job: hourly, daily, weekly, monthly or a cron expression, with the next runs below it.
- For the integrity check, **What it checks** (the backups of jobs or every file of every destination), **Skip backups that passed**, **Only backups newer than** and **Skip files larger than**. See [Backup Verification](/user-guide/features/backup-verification).

**Run now** starts a task at once and does not wait for it. The row shows it running and its outcome when it ends. A run of the integrity check opens in History.

## Notifications

Every event DBackup reports as a row with the channels it goes to, its reminder and its switch. The **Default channels** strip on top names where every event goes unless it has its own, and **Change** picks them.

- A click on an event opens its Edit dialog: **Report it**, **Send it to** the default channels or its own, **Tell the user too** for the sign-in events and **Remind while it lasts** for events that last. **Send a test** in its foot sends a sample.
- Ticked events go on, off or to other channels together with **Switch on**, **Switch off** and **Send to**.
- An event that is on without a channel to go to says **Nowhere yet** in amber, and the part shows how many there are.

A change here saves at once, without the bar at the foot. See [Notifications](/user-guide/features/notifications) for every event and what it reports.

## Data

**Data retention** and **Database** are described in [Data Retention & Database](/user-guide/admin/data-retention), **Recently deleted** in [Recently Deleted](/user-guide/admin/recently-deleted) and **Configuration backup** in [System Backup](/user-guide/features/system-backup).

## Sign-in

| Setting | What it does | Default |
| :--- | :--- | :--- |
| **Login page** | What the left of the login page shows beside the name of the instance: the logos of every adapter in rows that drift, or a picture of your own. A picture is a PNG, JPG or WebP up to 5 MB, best at least 1600 px wide. Everyone who opens the login page sees it, and it is part of the configuration backup. | DBackup logos |
| **Sessions last** | How long someone stays signed in, counted from the sign-in. Using DBackup does not extend it. A new length applies from their next sign-in. | 7 days |
| **Sign in with a passkey** | Whether a passkey signs someone in on its own. Off, the login page hides its button and the server refuses a passkey as the first step, also one sent to the API directly. A passkey as second factor after the password keeps working either way, for the account whose password was entered. | On |

A picture is kept the moment it is dropped and shows once **Your own image** is saved. **Remove** deletes it, and the login page shows the logos again. The logos stand still for anyone whose system asks for reduced motion.

`DISABLE_EMAIL_LOGIN=true` on the container turns the password sign-in off, and the part shows whether it is. While it is off and no sign-in provider is on, a passkey is the only way in, so its button cannot be turned off. The sign-in providers are set up under Users & Groups, see [SSO / OIDC](/user-guide/admin/sso).

## Passwords

What a new password needs: the one of a new user, one an admin sets, the change of one's own and the first account. **Strength** picks a level that fills in the rules below it, and changing a rule makes it **Custom**.

| Level | A new password needs |
| :--- | :--- |
| **Basic** | 8 characters or more, nothing else. What DBackup asked before the rules. |
| **Standard** | 12 characters or more, an upper and a lower case letter and a number, and not the name or the email. The level of a new instance. |
| **Strong** | 16 characters or more, an upper and a lower case letter, a number and a special character, and not the name or the email. |

| Rule | What it does |
| :--- | :--- |
| **Minimum length** | From 8 to 128 characters. |
| **Upper case letters**, **Lower case letters**, **Numbers** | At least one of each that is on. |
| **Special characters** | At least as many as set, from 1 to 8. Every character that is no letter, number or space counts, like `#` or `€`. |
| **Not the name or the email** | Refuses a password that holds a word of the name or of the email before the @, from 3 letters on. |

Below the rules they stand in one sentence, beside a password **Generate** would make. Generate makes 16 characters, or the minimum length when it is longer, and its special characters are only `! @ * - _ .`, which every keyboard has and no shell or URL trips over.

The fields of a new password tick off each rule as it holds, and the server refuses a password that breaks one, whichever way it comes in. Passwords that are set stay valid, the rules apply from their next change. An instance that ran before the rules keeps **Basic** after the update.

## HTTPS

The certificate DBackup answers with, from `/data/certs`: who it is issued to and by, until when it is valid, its SHA-256 fingerprint and the names it is valid for. From 30 days before its end the part warns.

- **Upload certificate** takes a certificate and its private key in PEM format. RSA, EC and Ed25519 keys are checked against the certificate before anything is replaced.
- **Make a new self-signed one** makes a certificate for a year. The old one stays when that fails.

A new certificate applies after a restart of DBackup. `DISABLE_HTTPS=true` on the container turns HTTPS off, for example behind a proxy that encrypts the way to it.

## Tenant Settings

With more than one tenant, **Administration → Settings** holds what belongs to the open tenant. Looking needs `tenant-settings:read`, changing `tenant-settings:write`, both from the group in that tenant. When another tab of the browser opened another tenant meanwhile, a change is refused until the page is loaded again, so it never lands in the wrong tenant.

- **Name and logo**: the name of the tenant and its logo, a PNG, JPG, GIF or WebP of up to 1 MB. The logo shows in the head of the sidebar, in the tenant switcher and on the Tenants page. A preview shows both.
- **Recently deleted**: what was deleted in the tenant, see [Recently deleted](/user-guide/admin/recently-deleted).
- **Notifications**: which channels of the tenant hear about its own data, like a failed backup, a restore, a storage alert, a connection that went offline or a failed integrity check. It works like the notifications of the instance, with default channels, a switch and own channels per event, and **Send a test**. A channel a job tells already gets the news of that run once. The home tenant reports through the notifications of the instance instead.

The tenants themselves are managed under **Platform → Tenants**, see [Tenants](/user-guide/admin/tenants#managing-tenants).

## Rate Limits

How many requests one address may make in a time window. See [Rate Limits](/user-guide/features/rate-limits).

## Privacy

**Name who started a backup in its metadata** writes the name of the person or the API key that started a backup into the `.meta.json` beside it. That file is not encrypted, so anyone who reads the destination reads it. Off, the file only says whether a schedule, a person or an API key started the backup. On by default.

## Who May Change What

- `settings:read` shows the page, `settings:write` changes it, starts the system tasks, sends test notifications and optimizes the database.
- **New channel** under Notifications also needs `notifications:write`.
- Only a platform admin sets up, starts and restores the configuration backup and downloads the database, everyone else sees the part and the row of its system task read-only, see [Groups & Permissions](/user-guide/admin/permissions#what-only-a-platform-admin-does). The tenants are managed with the rights of the platform, see [Managing Tenants](/user-guide/admin/tenants#managing-tenants).
- Every change writes an entry to the [Audit Log](/user-guide/admin/audit-log) of the home tenant with the values before and after, whichever tenant you have open.
