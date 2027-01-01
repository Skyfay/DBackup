import { PERMISSIONS } from "@/lib/auth/permissions";
import type { Area } from "./types";

const { PROFILE, SETTINGS } = PERMISSIONS;

export const account: Area = {
    "GET /api/auth/error/error": { open: "sends a failed sign-in back to the login page, reads nothing" },
    "GET /api/auth/sso-link-callback": { open: "compares the session with the token made before the redirect" },
    "GET /api/avatar/[userId]": { self: "the picture of someone the caller sees, else the answer of a person without one" },
    "GET /api/login-image": { open: "the picture of the login page" },
    "POST /api/login/provider": { open: "the login page finds a provider by the domain of an email, never a tenant" },
    "GET /api/settings/login-image": { needs: [SETTINGS.READ], apiKey: "home" },
    "POST /api/settings/login-image": { needs: [SETTINGS.WRITE], apiKey: "home" },
    "DELETE /api/settings/login-image": { needs: [SETTINGS.WRITE], apiKey: "home" },
    "POST /api/user/avatar": { self: "the own picture" },
    "DELETE /api/user/avatar": { self: "the own picture" },
    "GET /api/user/preferences": { open: "the own preference, and its default without a sign-in" },
    "auth/profile.ts saveProfileAccountAction": {
        name: { needs: [PROFILE.UPDATE_NAME] },
        email: { needs: [PROFILE.UPDATE_EMAIL] },
    },
    "auth/profile.ts saveProfileDatesAction": { self: "how dates show to the caller" },
    "auth/profile.ts saveTaskColorsAction": { self: "the own colors" },
    "auth/sso-connections.ts getMySsoConnections": { self: "the own sign-in links" },
    "auth/sso-connections.ts initiateSsoConnect": { needs: [PROFILE.MANAGE_SSO] },
    "auth/sso-connections.ts unlinkMySsoAccount": { needs: [PROFILE.MANAGE_SSO] },
    "auth/table-preferences.ts saveTableDefaults": { self: "the own tables" },
    "auth/table-preferences.ts saveTableLayout": { self: "the own tables" },
    "auth/table-preferences.ts saveViewLayout": { self: "the own pages" },
    "auth/user.ts updateOwnPassword": { needs: [PROFILE.UPDATE_PASSWORD] },
    "auth/user.ts updateUserPreferences": {
        own: { self: "the own preference" },
        other: { closed: "nobody changes the preferences of someone else" },
    },
    "GET /api/auth/[...all]": { open: "the sign-in library, its endpoints are not part of the matrix yet" },
    "POST /api/auth/[...all]": { open: "the sign-in library, its endpoints are not part of the matrix yet" },
};
