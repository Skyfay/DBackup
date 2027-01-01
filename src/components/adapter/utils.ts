/**
 * Adapter icon mapping - bundled Iconify icon data.
 *
 * Icons are imported directly from tree-shakeable @iconify-icons/* packages
 * so they work offline without API calls (important for self-hosted deployments).
 *
 * - @iconify-icons/logos         → SVG Logos (multi-colored brand icons)
 * - @iconify-icons/simple-icons  → Simple Icons (monochrome, brand color applied)
 * - @iconify-icons/mdi           → Material Design Icons (protocol, storage & generic icons)
 */

import type { IconifyIcon } from "@iconify/react";

// - SVG Logos (primary, multi-colored) -
import mysqlIcon from "@iconify-icons/logos/mysql-icon";
import postgresqlIcon from "@iconify-icons/logos/postgresql";
import mongodbIcon from "@iconify-icons/logos/mongodb-icon";
import redisIcon from "@iconify-icons/logos/redis";
import awsS3Icon from "@iconify-icons/logos/aws";
import cloudflareIcon from "@iconify-icons/logos/cloudflare-icon";
import dockerIcon from "@iconify-icons/logos/docker-icon";
import googleDriveIcon from "@iconify-icons/logos/google-drive";
import dropboxIcon from "@iconify-icons/logos/dropbox";
import onedriveIcon from "@iconify-icons/logos/microsoft-onedrive";
import discordIcon from "@iconify-icons/logos/discord-icon";
import slackIcon from "@iconify-icons/logos/slack-icon";
import teamsIcon from "@iconify-icons/logos/microsoft-teams";
import telegramIcon from "@iconify-icons/logos/telegram";
import azureIcon from "@iconify-icons/logos/microsoft-azure";

// - Simple Icons (fallback for brands not in SVG Logos) -
import mssqlIcon from "@iconify-icons/simple-icons/microsoftsqlserver";
import mariadbIcon from "@iconify-icons/simple-icons/mariadb";
import minioIcon from "@iconify-icons/simple-icons/minio";
import hetznerIcon from "@iconify-icons/simple-icons/hetzner";

// - Inline bundled icons (no npm package available; data fetched from Iconify API) -
const valkeyIcon: IconifyIcon = {
    body: '<path fill="#123678" fill-rule="evenodd" d="m126.1 431.2l-91.7-57.4V128.6L258.7 0l218.9 128.8v258L255.2 512L178 463.7V346.2L136.2 320V187l121.2-69.5l118.4 69.7v139.4L282 379.4v-56.1c28.1-10.8 48.3-38.6 48.3-71.5c0-42.3-33.5-76.3-74.3-76.3s-74.3 34-74.3 76.3c0 32.8 20.2 60.6 48.3 71.5v106.3l26.8 16.8l164.4-92.6V161.1L258.3 65.3l-167.5 96v181.3l35.3 22.1zM256 216.7c18.5 0 33.1 15.9 33.1 35.1c0 19.1-14.6 35.1-33.1 35.1s-33.1-15.9-33.1-35.1s14.6-35.1 33.1-35.1"/>',
    width: 512,
    height: 512,
};

// @iconify-icons/devicon (npm) hasn't republished with newer icons in a while and
// lacks "firebird" - source: devicon:firebird via the Iconify API (MIT licensed).
const firebirdIcon: IconifyIcon = {
    body: '<defs><linearGradient id="SVGtqaUweEC" x1="86.364" x2="86.364" y1="337.96" y2="7.121" gradientTransform="translate(-2.427 -1.8)scale(.37233)" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#f40a0b"/><stop offset="1" stop-color="#f5e710"/></linearGradient><linearGradient id="SVGGXnOQZZS" x1="216.108" x2="216.108" y1="348.988" y2="7.277" gradientTransform="translate(-2.427 -1.8)scale(.37233)" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#f40a0b"/><stop offset="1" stop-color="#f5e710"/></linearGradient></defs><path fill="#111" fill-rule="evenodd" d="M27.62 99.429c1.207 9.57 6.408 16.781 14.37 23.858l-2.869-1.447C16.496 112.109.68 89.617.68 63.453C.68 30.212 26.334 2.573 59.522.107C26.334 2.574.679 30.212.679 63.453C.68 30.212 26.334 2.573 59.522.107C21.509 7.613-14.923 51.524 27.62 99.43" clip-rule="evenodd"/><path fill="#111" fill-rule="evenodd" d="M114.397 43.214C111.528 22.652 95.739 8.257 66.974 0c33.938 1.501 60.719 29.488 60.719 63.453c0 35.091-26.432 62.22-60.772 63.775c-3.244.161-6.488-.402-9.651-1.394V54.258q1.568-2.372 0-4.745V34.287h3.512c-1.368-.912-2.52-1.609-3.512-2.038v-4.396c18.417 7.023 26.968 7.828 25.681 2.332c1.609 4.53.215 6.595-4.182 6.14c-5.066-.778-8.203-.43-9.436 1.071q13.632 6.756 14.557 13.11c.857 7.13-2.52 14.985-10.134 23.59c-4.798 5.978-2.305 12.331 5.442 13.35c24.047-1.18 35.788-15.95 35.199-44.232m-57.127 82.62c-7.345-2.278-13.94-6.863-17.157-10.053c-5.683-5.897-9.543-15.334-10.964-28.952c0-.08-.027-.16-.027-.241v-4.61c.885-10.938 8.176-18.632 21.929-23.055c3.11-1.528 5.2-3.083 6.219-4.665zm0-76.32c-.43-.698-1.1-1.395-1.93-2.118c-.75-.751-2.36-1.502-4.799-2.225c-5.576-.161-8.605 1.233-9.088 4.208c-9.463-4.208-9.73-9.007-.83-14.368c1.742-.67 4.289-.912 7.666-.778c-1.394-6.166.965-8.551 7.104-7.104c.644.241 1.26.483 1.877.724v4.396c-2.815-1.313-3.914-.643-3.324 2.038h3.324z" clip-rule="evenodd"/><path fill="url(#SVGtqaUweEC)" fill-rule="evenodd" d="M27.248 100.173c1.207 9.57 6.407 16.782 14.37 23.86l-2.87-1.449C16.124 112.854.308 90.362.308 64.198C.308 30.957 25.963 3.318 59.15.852C25.962 3.318.307 30.957.307 64.198c0-33.241 25.655-60.88 58.842-63.346c-38.013 7.506-74.444 51.417-31.9 99.321" clip-rule="evenodd"/><path fill="url(#SVGGXnOQZZS)" fill-rule="evenodd" d="M114.024 43.958C111.156 23.397 95.366 9.001 66.602.745c33.938 1.5 60.719 29.488 60.719 63.453c0 35.09-26.432 62.22-60.773 63.775c-3.244.16-6.487-.402-9.65-1.394V55.003q1.568-2.373 0-4.745V35.031h3.511c-1.367-.911-2.52-1.608-3.511-2.037v-4.396c18.416 7.023 26.968 7.827 25.681 2.332c1.608 4.53.215 6.594-4.182 6.139c-5.067-.778-8.203-.43-9.436 1.072q13.631 6.756 14.556 13.109c.858 7.13-2.52 14.985-10.133 23.59c-4.798 5.978-2.305 12.332 5.442 13.35c24.046-1.179 35.788-15.95 35.198-44.232m-57.126 82.62c-7.346-2.278-13.94-6.862-17.157-10.052c-5.683-5.898-9.544-15.334-10.964-28.952c0-.08-.027-.16-.027-.241v-4.611c.884-10.938 8.176-18.631 21.928-23.055c3.11-1.528 5.2-3.082 6.22-4.664zm0-76.32c-.43-.697-1.1-1.394-1.93-2.118c-.751-.75-2.36-1.501-4.8-2.225c-5.575-.16-8.604 1.233-9.087 4.209c-9.463-4.209-9.731-9.007-.83-14.369c1.742-.67 4.288-.911 7.666-.777c-1.394-6.166.965-8.552 7.104-7.104c.643.241 1.26.482 1.877.724v4.396c-2.815-1.314-3.914-.643-3.325 2.037h3.325z" clip-rule="evenodd"/>',
    width: 128,
    height: 128,
};

// - Material Design Icons (protocol, storage & generic icons) -
import harddiskIcon from "@iconify-icons/mdi/harddisk";
import sshIcon from "@iconify-icons/mdi/ssh";
import swapVerticalIcon from "@iconify-icons/mdi/swap-vertical";
import cloudUploadIcon from "@iconify-icons/mdi/cloud-upload";
import folderNetworkIcon from "@iconify-icons/mdi/folder-network";
import folderSyncIcon from "@iconify-icons/mdi/folder-sync";
import emailIcon from "@iconify-icons/mdi/email";
import webhookIcon from "@iconify-icons/mdi/webhook";
import bellRingIcon from "@iconify-icons/mdi/bell-ring";
import messageTextIcon from "@iconify-icons/mdi/message-text";
import bellAlertIcon from "@iconify-icons/mdi/bell-alert";
import cellphoneMessageIcon from "@iconify-icons/mdi/cellphone-message";
import discIcon from "@iconify-icons/mdi/disc";

// logos:sqlite is the wordmark, which is unreadable at icon size. Source: devicon:sqlite
// via the Iconify API (MIT licensed), like the Firebird icon above.
const sqliteIcon: IconifyIcon = {
    body: '<defs><linearGradient id="SVG89VyEssG" x1="-15.615" x2="-6.741" y1="-9.108" y2="-9.108" gradientTransform="rotate(90 -90.486 64.634)scale(9.2712)" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#95d7f4"/><stop offset=".92" stop-color="#0f7fcc"/><stop offset="1" stop-color="#0f7fcc"/></linearGradient></defs><path fill="#0b7fcc" d="M69.5 99.176c-.059-.73-.094-1.2-.094-1.2S67.2 83.087 64.57 78.642c-.414-.707.043-3.594 1.207-7.88c.68 1.169 3.54 6.192 4.118 7.81c.648 1.824.78 2.347.78 2.347s-1.57-8.082-4.144-12.797a162 162 0 0 1 2.004-6.265c.973 1.71 3.313 5.859 3.828 7.3c.102.293.192.543.27.774l.074-.414c-.59-2.504-1.75-6.86-3.336-10.082c3.52-18.328 15.531-42.824 27.84-53.754H16.9c-5.387 0-9.789 4.406-9.789 9.789v88.57c0 5.383 4.406 9.789 9.79 9.789h52.897a119 119 0 0 1-.297-14.652"/><path fill="url(#SVG89VyEssG)" d="M65.777 70.762c.68 1.168 3.54 6.188 4.117 7.809c.649 1.824.781 2.347.781 2.347s-1.57-8.082-4.144-12.797a165 165 0 0 1 2.004-6.27c.887 1.567 2.922 5.169 3.652 6.872l.082-.961c-.648-2.496-1.633-5.766-2.898-8.328c3.242-16.871 13.68-38.97 24.926-50.898H16.899a6.94 6.94 0 0 0-6.934 6.933v82.11c17.527-6.731 38.664-12.88 56.855-12.614c-.672-2.605-1.441-4.96-2.25-6.324c-.414-.707.043-3.597 1.207-7.879"/><path fill="#003956" d="M115.95 2.781c-5.5-4.906-12.164-2.933-18.734 2.899a44 44 0 0 0-2.914 2.859c-11.25 11.926-21.684 34.023-24.926 50.895c1.262 2.563 2.25 5.832 2.894 8.328c.168.64.32 1.242.442 1.754c.285 1.207.437 1.996.437 1.996s-.101-.383-.515-1.582c-.078-.23-.168-.484-.27-.773a8 8 0 0 0-.172-.434c-.734-1.703-2.765-5.305-3.656-6.867c-.762 2.25-1.437 4.36-2.004 6.265c2.578 4.715 4.149 12.797 4.149 12.797s-.137-.523-.782-2.347c-.578-1.621-3.441-6.64-4.117-7.809c-1.164 4.281-1.625 7.172-1.207 7.88c.809 1.362 1.574 3.722 2.25 6.323c1.524 5.867 2.586 13.012 2.586 13.012s.031.469.094 1.2a119 119 0 0 0 .297 14.651c.504 6.11 1.453 11.363 2.664 14.172l.828-.449c-1.781-5.535-2.504-12.793-2.188-21.156c.48-12.793 3.422-28.215 8.856-44.289c9.191-24.27 21.938-43.738 33.602-53.035c-10.633 9.602-25.023 40.684-29.332 52.195c-4.82 12.891-8.238 24.984-10.301 36.574c3.55-10.863 15.047-15.53 15.047-15.53s5.637-6.958 12.227-16.888c-3.95.903-10.43 2.442-12.598 3.352c-3.2 1.344-4.067 1.8-4.067 1.8s10.371-6.312 19.27-9.171c12.234-19.27 25.562-46.648 12.141-58.621"/>',
    width: 128,
    height: 128,
};

// Map adapter IDs to bundled IconifyIcon data objects
const ADAPTER_ICON_MAP: Record<string, IconifyIcon> = {
    // Databases
    "mysql": mysqlIcon,
    "mariadb": mariadbIcon,
    "postgres": postgresqlIcon,
    "mongodb": mongodbIcon,
    "sqlite": sqliteIcon,
    "redis": redisIcon,
    "valkey": valkeyIcon,
    "mssql": mssqlIcon,
    // logos:microsoft-azure is multi-colour, so no ADAPTER_COLOR_MAP entry is needed.
    "azure-sql": azureIcon,
    // logos:cloudflare-icon is multi-colour, like the one of R2.
    "cloudflare-d1": cloudflareIcon,
    "firebird": firebirdIcon,

    // Storage - Local
    "local-filesystem": harddiskIcon,

    // Storage - Containers
    "docker-volume": dockerIcon,

    // Storage - S3
    "s3-aws": awsS3Icon,
    "s3-generic": minioIcon,
    "s3-r2": cloudflareIcon,
    "s3-hetzner": hetznerIcon,

    // Storage - Cloud Drives
    "google-drive": googleDriveIcon,
    "dropbox": dropboxIcon,
    "onedrive": onedriveIcon,

    // Storage - Network
    "sftp": sshIcon,
    "ftp": swapVerticalIcon,
    "webdav": cloudUploadIcon,
    "smb": folderNetworkIcon,
    "rsync": folderSyncIcon,

    // Notifications
    "discord": discordIcon,
    "slack": slackIcon,
    "teams": teamsIcon,
    "generic-webhook": webhookIcon,
    "gotify": bellRingIcon,
    "ntfy": messageTextIcon,
    "pushover": bellAlertIcon,
    "telegram": telegramIcon,
    "twilio-sms": cellphoneMessageIcon,
    "email": emailIcon,
};

/** Returns the bundled Iconify icon data for a given adapter ID */
export function getAdapterIcon(adapterId: string): IconifyIcon {
    return ADAPTER_ICON_MAP[adapterId] ?? discIcon;
}

// Brand colors for monochrome simple-icons entries only
// (logos:* icons already have colors embedded in their SVGs)
const ADAPTER_COLOR_MAP: Record<string, string> = {
    "mariadb": "#C49A6C",
    "mssql": "#CC2927",
    "s3-generic": "#C72E49",
    "s3-hetzner": "#D50C2D",
};

export function getAdapterColor(adapterId: string): string | undefined {
    return ADAPTER_COLOR_MAP[adapterId];
}
