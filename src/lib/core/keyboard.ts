/** What a browser says of the machine it runs on. Chromium browsers name the platform, the others only the user agent. */
interface Machine {
    userAgent: string;
    userAgentData?: { platform?: string };
}

/** Whether the browser runs on a Mac, iPhone or iPad, whose keyboards say ⌘ where others say Ctrl. */
export function usesAppleKeys({ userAgent, userAgentData }: Machine): boolean {
    if (userAgentData?.platform) return /^(macOS|iOS)$/i.test(userAgentData.platform);
    return /Macintosh|Mac OS X|iPhone|iPad/i.test(userAgent);
}
