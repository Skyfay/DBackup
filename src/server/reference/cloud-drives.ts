import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";

export const cloudDrivesNotes = {
    "POST /adapters/dropbox/auth": {
        tag: "Vault",
        id: "dropboxAuth",
        title: "Generate Dropbox OAuth URL",
        text: `
            Generates a Dropbox OAuth authorization URL for an \`OAUTH\` credential profile.
            This starts a browser-based consent flow - opening the returned \`authUrl\` and
            completing consent writes the resulting refresh token back into the profile.

            Only a signed-in person brings the authorization back to the callback, so an API key
            gets \`403\` here.
        `,
        access: "`credentials:write`, with a session",
        body: {
            credentialId: "OAUTH credential profile ID to authorize",
        },
        answers: {
            200: { text: "Authorization URL generated", schema: found(object({ authUrl: z.string() })) },
            404: true,
        },
    },

    "POST /adapters/dropbox/validate-token": {
        tag: "Vault",
        id: "dropboxValidateToken",
        title: "Validate Dropbox OAuth Token",
        text: "Checks whether the stored refresh token for an OAUTH credential profile is still accepted by Dropbox.",
        answers: {
            200: { text: "Validation result", schema: object({
                valid: z.boolean(),
                message: z.string().meta({ example: "Authorization expired. Please re-authorize with Dropbox." }),
            }) },
        },
    },

    "POST /adapters/google-drive/auth": {
        tag: "Vault",
        id: "googleDriveAuth",
        title: "Generate Google Drive OAuth URL",
        text: `
            Generates a Google OAuth authorization URL for an \`OAUTH\` credential profile.
            This starts a browser-based consent flow - opening the returned \`authUrl\` and
            completing consent writes the resulting refresh token back into the profile.

            Only a signed-in person brings the authorization back to the callback, so an API key
            gets \`403\` here.
        `,
        access: "`credentials:write`, with a session",
        body: {
            credentialId: "OAUTH credential profile ID to authorize",
        },
        answers: {
            200: { text: "Authorization URL generated", schema: found(object({ authUrl: z.string() })) },
            404: true,
        },
    },

    "POST /adapters/google-drive/validate-token": {
        tag: "Vault",
        id: "googleDriveValidateToken",
        title: "Validate Google Drive OAuth Token",
        text: "Checks whether the stored refresh token for an OAUTH credential profile is still accepted by Google.",
        answers: {
            200: { text: "Validation result", schema: object({
                valid: z.boolean(),
                message: z.string().meta({ example: "Authorization expired. Please re-authorize with Google." }),
            }) },
        },
    },

    "POST /adapters/onedrive/auth": {
        tag: "Vault",
        id: "onedriveAuth",
        title: "Generate OneDrive OAuth URL",
        text: `
            Generates a Microsoft OAuth authorization URL for an \`OAUTH\` credential profile.
            This starts a browser-based consent flow - opening the returned \`authUrl\` and
            completing consent writes the resulting refresh token back into the profile.

            Only a signed-in person brings the authorization back to the callback, so an API key
            gets \`403\` here.
        `,
        access: "`credentials:write`, with a session",
        body: {
            credentialId: "OAUTH credential profile ID to authorize",
        },
        answers: {
            200: { text: "Authorization URL generated", schema: found(object({ authUrl: z.string() })) },
            404: true,
        },
    },

    "POST /adapters/onedrive/validate-token": {
        tag: "Vault",
        id: "onedriveValidateToken",
        title: "Validate OneDrive OAuth Token",
        text: "Checks whether the stored refresh token for an OAUTH credential profile is still accepted by Microsoft.",
        answers: {
            200: { text: "Validation result", schema: object({
                valid: z.boolean(),
                message: z.string().meta({ example: "Authorization expired. Please re-authorize with Microsoft." }),
            }) },
        },
    },
} satisfies RouteNotes;
