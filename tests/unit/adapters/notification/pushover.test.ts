import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PushoverAdapter, buildHtmlMessage, resolvePriority } from "@/lib/adapters/notification/pushover";
import { PushoverSchema } from "@/lib/adapters/definitions";

describe("Pushover Adapter", () => {
    const mockFetch = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        global.fetch = mockFetch;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const baseConfig = PushoverSchema.parse({ appToken: "azGDORePK8gMaC0QOYAMyEEuzJnyUi", userKey: "uQiRzpo4DXghDmr9QzzfQu27cmVRsG" });
    const sent = () => new URLSearchParams(mockFetch.mock.calls[0][1].body as string);

    describe("schema", () => {
        it("defaults to normal, high on a failure and the emergency timings of the API", () => {
            expect(baseConfig).toMatchObject({ priority: "normal", failurePriority: "high", retry: 60, expire: 3600 });
        });

        it("refuses a retry under 30 seconds and an expiry beyond 10800 seconds", () => {
            expect(PushoverSchema.safeParse({ ...baseConfig, retry: 10 }).success).toBe(false);
            expect(PushoverSchema.safeParse({ ...baseConfig, expire: 20000 }).success).toBe(false);
        });
    });

    describe("test()", () => {
        it("sends a low priority message to the API", async () => {
            mockFetch.mockResolvedValue({ ok: true, status: 200 });

            const result = await PushoverAdapter.test!(baseConfig);

            expect(result.success).toBe(true);
            expect(mockFetch).toHaveBeenCalledWith(
                "https://api.pushover.net/1/messages.json",
                expect.objectContaining({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }),
            );
            const body = sent();
            expect(body.get("token")).toBe(baseConfig.appToken);
            expect(body.get("user")).toBe(baseConfig.userKey);
            expect(body.get("priority")).toBe("-1");
            expect(body.get("title")).toContain("Connection Test");
            expect(body.has("retry")).toBe(false);
        });

        it("reports the errors Pushover gives", async () => {
            mockFetch.mockResolvedValue({
                ok: false,
                status: 400,
                statusText: "Bad Request",
                json: () => Promise.resolve({ status: 0, user: "invalid", errors: ["user identifier is not a valid user, group, or subscribed user key"] }),
            });

            const result = await PushoverAdapter.test!(baseConfig);

            expect(result.success).toBe(false);
            expect(result.message).toBe("Pushover returned 400: user identifier is not a valid user, group, or subscribed user key");
        });

        it("reports a network error", async () => {
            mockFetch.mockRejectedValue(new Error("getaddrinfo ENOTFOUND api.pushover.net"));

            const result = await PushoverAdapter.test!(baseConfig);

            expect(result).toEqual({ success: false, message: "getaddrinfo ENOTFOUND api.pushover.net" });
        });
    });

    describe("priorities", () => {
        it("maps a test, a failure and everything else", () => {
            expect(resolvePriority(baseConfig, { eventType: "test" })).toBe(-1);
            expect(resolvePriority(baseConfig, { success: false })).toBe(1);
            expect(resolvePriority(baseConfig, { success: true })).toBe(0);
            expect(resolvePriority({ ...baseConfig, priority: "lowest" }, { success: true })).toBe(-2);
            expect(resolvePriority({ ...baseConfig, failurePriority: "emergency" }, { success: false })).toBe(2);
        });

        it("adds retry and expire only to an emergency", async () => {
            mockFetch.mockResolvedValue({ ok: true });
            const config = { ...baseConfig, failurePriority: "emergency" as const, retry: 120, expire: 1800 };

            await PushoverAdapter.send(config, "Backup failed", { title: "Backup failed", success: false });
            expect(sent().get("priority")).toBe("2");
            expect(sent().get("retry")).toBe("120");
            expect(sent().get("expire")).toBe("1800");

            mockFetch.mockClear();
            await PushoverAdapter.send(config, "Backup done", { title: "Backup done", success: true });
            expect(sent().get("priority")).toBe("0");
            expect(sent().has("retry")).toBe(false);
            expect(sent().has("expire")).toBe(false);
        });
    });

    describe("send()", () => {
        it("sends the title, the fields as HTML, the device and the sound", async () => {
            mockFetch.mockResolvedValue({ ok: true });

            const ok = await PushoverAdapter.send({ ...baseConfig, device: "iphone, desktop", sound: " siren " }, "Backup completed", {
                title: "Backup Successful",
                success: true,
                fields: [{ name: "Job", value: "Nightly" }, { name: "Size", value: "" }],
            });

            expect(ok).toBe(true);
            const body = sent();
            expect(body.get("title")).toBe("Backup Successful");
            expect(body.get("html")).toBe("1");
            expect(body.get("message")).toBe("Backup completed\n\n<b>Job:</b> Nightly\n<b>Size:</b> -");
            expect(body.get("device")).toBe("iphone,desktop");
            expect(body.get("sound")).toBe("siren");
        });

        it("links to the first action with the address of the instance", async () => {
            mockFetch.mockResolvedValue({ ok: true });

            await PushoverAdapter.send(baseConfig, "Backup failed", {
                title: "Backup failed",
                success: false,
                actions: [{ label: "Open the run", href: "/dashboard/history?run=1", icon: "history" }],
                brand: { instanceName: null, baseUrl: "https://backup.example.com", timeZone: "UTC" },
            });

            expect(sent().get("url")).toBe("https://backup.example.com/dashboard/history?run=1");
            expect(sent().get("url_title")).toBe("Open the run");
        });

        it("leaves the link out when the instance has no address", async () => {
            mockFetch.mockResolvedValue({ ok: true });

            await PushoverAdapter.send(baseConfig, "Backup failed", {
                title: "Backup failed",
                success: false,
                actions: [{ label: "Open the run", href: "/dashboard/history?run=1", icon: "history" }],
                brand: { instanceName: null, baseUrl: null, timeZone: "UTC" },
            });

            expect(sent().has("url")).toBe(false);
        });

        it("keeps the title and the message within the limits of the API", async () => {
            mockFetch.mockResolvedValue({ ok: true });
            const fields = Array.from({ length: 60 }, (_, i) => ({ name: `Field ${i}`, value: "x".repeat(30) }));

            await PushoverAdapter.send(baseConfig, "e".repeat(5000), { title: "t".repeat(400), success: false, fields });

            expect(sent().get("title")!.length).toBeLessThanOrEqual(250);
            expect(sent().get("message")!.length).toBeLessThanOrEqual(1024);
        });

        it("cuts whole lines, never a tag", () => {
            const fields = Array.from({ length: 60 }, (_, i) => ({ name: `Field ${i}`, value: "x".repeat(30) }));
            const text = buildHtmlMessage("Backup failed", { fields });

            expect(text.length).toBeLessThanOrEqual(1024);
            expect(text.endsWith("\n…")).toBe(true);
            for (const line of text.split("\n").slice(2, -1)) expect(line).toMatch(/^<b>Field \d+:<\/b> x+$/);
        });

        it("returns false and does not throw when Pushover refuses the message", async () => {
            mockFetch.mockResolvedValue({ ok: false, status: 429, statusText: "Too Many Requests", json: () => Promise.reject(new Error("no json")) });

            expect(await PushoverAdapter.send(baseConfig, "Test")).toBe(false);
        });

        it("returns false on a network error", async () => {
            mockFetch.mockRejectedValue(new Error("Network error"));

            expect(await PushoverAdapter.send(baseConfig, "Test")).toBe(false);
        });
    });
});
