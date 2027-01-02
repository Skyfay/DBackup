/** The limits without a setting. In a file of their own, so the page that shows them loads no limiter. */
export const RATE_LIMIT_DEFAULTS = {
    auth: { points: 5, duration: 60 },
    api: { points: 100, duration: 60 },
    mutation: { points: 20, duration: 60 },
} as const;
