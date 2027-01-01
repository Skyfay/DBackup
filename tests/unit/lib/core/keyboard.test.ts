// @vitest-environment node
import { describe, expect, it } from "vitest";
import { usesAppleKeys } from "@/lib/core/keyboard";

const machine = (userAgent: string, platform?: string) => ({ userAgent, ...(platform && { userAgentData: { platform } }) });

describe("which keys the search shows", () => {
    it("trusts the platform a Chromium browser names", () => {
        expect(usesAppleKeys(machine("Windows NT 10.0", "macOS"))).toBe(true);
        expect(usesAppleKeys(machine("", "iOS"))).toBe(true);
        expect(usesAppleKeys(machine("Macintosh", "Windows"))).toBe(false);
        expect(usesAppleKeys(machine("", "Linux"))).toBe(false);
    });

    it("reads the user agent of Safari and Firefox, which name no platform", () => {
        expect(usesAppleKeys(machine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15"))).toBe(true);
        expect(usesAppleKeys(machine("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)"))).toBe(true);
        expect(usesAppleKeys(machine("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0"))).toBe(false);
        expect(usesAppleKeys(machine(""))).toBe(false);
    });
});
