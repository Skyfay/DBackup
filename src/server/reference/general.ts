import { z } from "zod";

import { found, object, type RouteNotes } from "./describe";
import { SearchHit } from "./schemas/general";

export const generalNotes = {
    "GET /search": {
        tag: "Search",
        id: "search",
        title: "Search",
        text: "Finds jobs, their backups, connections, databases, runs, people, groups, API keys, templates, encryption keys and saved logins by name, up to 5 of each kind. Each kind is searched only while the caller may open the page that lists it, so the endpoint needs no permission of its own and a caller who may see none of them gets no hits.",
        required: ["q"],
        query: {
            q: "What to find. Fewer than 2 characters find nothing.",
        },
        answers: {
            200: { text: "The hits, grouped by kind in a fixed order", schema: found(object({ hits: z.array(SearchHit) })) },
        },
    },

    "GET /shared/download": {
        tag: "Storage Explorer",
        id: "downloadSharedDump",
        title: "Download the Dump of a Shared Database",
        text: `
            Hands a tenant the dump of a database another tenant shares with it, which **Download the
            dump** in the web UI pulled out of the backup first. The address carries the token alone, so
            the tenant never learns the destination it came from. The token holds once, for five minutes,
            for the person and the tenant that asked for it. Getting one is a step of the web UI only for
            now, so the route serves the browser that asked.
        `,
        required: ["token"],
        query: { token: "The token of the prepared dump" },
        answers: {
            200: { text: "The dump as a file", file: "application/octet-stream" },
            410: "The token is used, expired, or of another person or tenant",
        },
    },

    "POST /login/provider": {
        tag: "Sign-in",
        id: "findDomainProvider",
        title: "Provider of an Email Domain",
        text: `
            The sign-in provider that is on and claims the domain of an email, of the platform or of a
            tenant, for the login page while someone types. Public, since nobody is signed in there. It
            answers for one domain at a time and never names a tenant. The rate limit of changing
            requests applies.
        `,
        body: {
            domain: { example: "acme.com" },
        },
        answers: {
            200: { text: "The provider, null when none claims the domain", schema: found(object({
                provider: object({
                    providerId: z.string(),
                    name: z.string(),
                    adapterId: z.string(),
                    domain: z.string().nullable().describe("Emails of this domain sign in with the provider."),
                    allowProvisioning: z.boolean().describe("Whether the provider makes an account for someone new"),
                }).nullable(),
            })) },
            400: "The body is not JSON or names no domain",
        },
    },
} satisfies RouteNotes;
