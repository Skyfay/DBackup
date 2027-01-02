/**
 * The folders of a cloud drive for the folder picker of the connection form, one level at a time and
 * in the same shape for every drive. The saved login is read by the caller, who checked who may use it.
 */

import { Client } from "@microsoft/microsoft-graph-client";
import { Dropbox } from "dropbox";
import { auth as googleAuth, drive, type drive_v3 } from "@googleapis/drive";

import type { OAuthProvider } from "@/lib/auth/oauth-state";
import type { OAuthData } from "@/lib/core/credentials";
import { refreshMicrosoftToken } from "./cloud-drive-logins";

export interface CloudFolder {
    name: string;
    type: "directory";
    /** What opens the folder next: its path, or its ID on Google Drive. */
    path: string;
}

export interface CloudFolderListing {
    currentPath: string;
    currentName: string;
    /** Null at the top. */
    parentPath: string | null;
    entries: CloudFolder[];
}

/** The folder above and the name of a folder named by its path, where the top is "" and called `topName`. */
function placeOf(path: string, root: "" | "/", topName: string): Pick<CloudFolderListing, "currentName" | "parentPath"> {
    const parts = path.split("/").filter(Boolean);
    if (!path) return { currentName: topName, parentPath: null };
    return { currentName: parts.at(-1) ?? "Root", parentPath: parts.length > 1 ? root + parts.slice(0, -1).join("/") : "" };
}

/** The SDK calls `buffer()` of an answer, which the built-in fetch does not have. */
const dropboxFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    return "buffer" in response ? response : Object.assign(response, { buffer: async () => Buffer.from(await response.arrayBuffer()) });
};

async function dropboxFolders({ clientId, clientSecret, refreshToken }: OAuthData, folderPath: string): Promise<CloudFolderListing> {
    const drive = new Dropbox({ clientId, clientSecret, refreshToken, fetch: dropboxFetch });
    const entries: CloudFolder[] = [];
    let page = (await drive.filesListFolder({ path: folderPath, recursive: false, include_deleted: false, limit: 2000 })).result;
    for (;;) {
        for (const entry of page.entries) {
            if (entry[".tag"] !== "folder") continue;
            entries.push({ name: entry.name, type: "directory", path: entry.path_display || entry.path_lower || `${folderPath}/${entry.name}` });
        }
        if (!page.has_more || !page.cursor) break;
        page = (await drive.filesListFolderContinue({ cursor: page.cursor })).result;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    return { currentPath: folderPath, ...placeOf(folderPath, "/", "Dropbox (Root)"), entries };
}

async function oneDriveFolders(login: OAuthData, folderPath: string): Promise<CloudFolderListing> {
    const token = await refreshMicrosoftToken(login);
    const client = Client.init({ authProvider: (done) => done(null, token) });
    // Trimmed without a regular expression, which a long run of slashes could slow down.
    let currentPath = folderPath;
    while (currentPath.startsWith("/")) currentPath = currentPath.slice(1);
    while (currentPath.endsWith("/")) currentPath = currentPath.slice(0, -1);

    const entries: CloudFolder[] = [];
    let url: string | null = currentPath ? `/me/drive/root:/${currentPath}:/children` : "/me/drive/root/children";
    while (url) {
        const page = await client.api(url).select("id,name,folder").filter("folder ne null").top(200).orderby("name").get();
        for (const item of page.value || []) {
            if (item.folder) entries.push({ name: item.name, type: "directory", path: currentPath ? `${currentPath}/${item.name}` : item.name });
        }
        url = page["@odata.nextLink"] || null;
    }
    return { currentPath, ...placeOf(currentPath, "", "OneDrive (Root)"), entries };
}

function googleDrive({ clientId, clientSecret, refreshToken }: OAuthData): drive_v3.Drive {
    const auth = new googleAuth.OAuth2(clientId, clientSecret);
    auth.setCredentials({ refresh_token: refreshToken });
    return drive({ version: "v3", auth });
}

/** A folder of Google Drive is named by its ID, `root` for My Drive. */
async function googleDriveFolders(login: OAuthData, folderId: string): Promise<CloudFolderListing> {
    const drive = googleDrive(login);
    const currentPath = folderId || "root";
    const entries: CloudFolder[] = [];
    let pageToken: string | undefined;
    do {
        const page: drive_v3.Schema$FileList = (await drive.files.list({
            q: `'${currentPath}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
            fields: "nextPageToken, files(id, name)",
            spaces: "drive",
            orderBy: "name",
            pageSize: 100,
            pageToken,
        })).data;
        for (const file of page.files ?? []) entries.push({ name: file.name || "Untitled", type: "directory", path: file.id! });
        pageToken = page.nextPageToken || undefined;
    } while (pageToken);
    if (currentPath === "root") return { currentPath, currentName: "My Drive", parentPath: null, entries };

    // A folder shared from another drive may hide its name or its parent, and then leads back to the top.
    const folder = await drive.files.get({ fileId: currentPath, fields: "name, parents" }).then((answer) => answer.data, () => null);
    return { currentPath, currentName: folder?.name || currentPath, parentPath: folder?.parents?.[0] ?? "root", entries };
}

/** Deeper than any folder someone picks, so a loop in the parents cannot walk forever. */
const MAX_TRAIL = 64;

/**
 * The folders from the top of My Drive down to `folderId`, walked up by parent, which is where the
 * picker opens for a connection that holds a folder. The walk ends at My Drive, or at a folder
 * shared from another drive whose parent the account cannot read.
 */
export async function googleDriveTrail(login: OAuthData, folderId: string): Promise<{ name: string; path: string }[]> {
    const drive = googleDrive(login);
    const top = (await drive.files.get({ fileId: "root", fields: "id" })).data.id;
    const trail: { name: string; path: string }[] = [];
    let id: string | undefined = folderId || "root";
    while (id && id !== "root" && id !== top && trail.length < MAX_TRAIL) {
        const folder: drive_v3.Schema$File | null = await drive.files.get({ fileId: id, fields: "id, name, parents" }).then((answer) => answer.data, () => null);
        if (!folder) break;
        trail.unshift({ name: folder.name || "Untitled", path: folder.id || id });
        id = folder.parents?.[0];
    }
    return trail;
}

/** Lists the folders one level below `folder`, "" for the top. */
export const CLOUD_FOLDERS: Record<OAuthProvider, (login: OAuthData, folder: string) => Promise<CloudFolderListing>> = {
    dropbox: dropboxFolders,
    "google-drive": googleDriveFolders,
    onedrive: oneDriveFolders,
};
