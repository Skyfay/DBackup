/**
 * The files of a SQLite connection in its form: one path per row without a name, and what a save
 * stores of it. A connection of an earlier version holds one path, which stays in that form until a
 * second file is added.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/adapter/host-local-access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/components/adapter/host-local-access")>()),
    useMayReachServer: () => true,
}));
vi.mock("@/components/system/file-browser-dialog", () => ({ FileBrowserDialog: () => null }));

import { Form } from "@/components/ui/form";
import { getAdapterDefinition } from "@/lib/adapters/definitions";
import { buildConnectionFormSchema } from "@/components/adapter/connection-form-schema";
import { SqliteFileFields } from "@/components/adapter/sqlite-file-fields";
import type { AdapterConfig } from "@/components/adapter/types";
import { useConnectionForm } from "@/components/adapter/use-connection-form";

const sqlite = getAdapterDefinition("sqlite")!;
const requests: { url: string; config: Record<string, unknown> }[] = [];

beforeEach(() => {
    requests.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        requests.push({ url, config: JSON.parse(String(init?.body)).config });
        return new Response(JSON.stringify({ success: true, id: "c1" }));
    }));
});

afterEach(() => vi.unstubAllGlobals());

const connection = (config: Record<string, unknown>) =>
    ({ id: "c1", name: "App", adapterId: "sqlite", type: "database", config: JSON.stringify(config) }) as unknown as AdapterConfig;

function Fields({ initialData }: { initialData?: AdapterConfig }) {
    const { form, onValid } = useConnectionForm({ adapter: sqlite, initialData, onSaved: vi.fn() });
    return (
        <Form {...form}>
            <SqliteFileFields />
            <button type="button" onClick={() => onValid(form.getValues())}>Save</button>
        </Form>
    );
}

describe("the files of a SQLite connection", () => {
    it("adds a file of the same name under a name with its folder, and the saved one keeps its name", async () => {
        const user = userEvent.setup();
        render(<Fields initialData={connection({ mode: "local", path: "/srv/app1/data.db" })} />);
        expect(screen.queryByTitle("Remove this file")).toBeNull();

        await user.click(screen.getByRole("button", { name: "Add another file" }));
        await user.type(screen.getByLabelText("Database file 2"), "/srv/app2/data.db");
        expect(screen.getByText("app2-data.db")).toBeTruthy();

        await user.click(screen.getByRole("button", { name: "Save" }));
        await vi.waitFor(() => expect(requests).toHaveLength(2));
        // The test and the save send the same config.
        for (const { config } of requests) {
            expect(config).not.toHaveProperty("path");
            expect(config).toMatchObject({ mode: "local", databases: [{ name: "data.db", path: "/srv/app1/data.db" }, { name: "app2-data.db", path: "/srv/app2/data.db" }] });
        }
    });

    it("removes a file and keeps the others", async () => {
        const user = userEvent.setup();
        render(<Fields initialData={connection({ mode: "local", databases: [{ name: "store.db", path: "/a/store.db" }, { name: "idp.db", path: "/a/idp.db" }] })} />);
        await user.click(screen.getByRole("button", { name: "Remove /a/store.db" }));
        await user.click(screen.getByRole("button", { name: "Save" }));
        await vi.waitFor(() => expect(requests).toHaveLength(2));
        expect(requests[1].config.databases).toEqual([{ name: "idp.db", path: "/a/idp.db" }]);
    });

    it("leaves the single path of an earlier version as it is", async () => {
        const { result } = renderHook(() => useConnectionForm({ adapter: sqlite, initialData: connection({ mode: "local", path: "/srv/app.db" }), onSaved: vi.fn() }));
        await act(async () => { await result.current.onValid(result.current.form.getValues()); });
        expect(requests[1].config).toMatchObject({ mode: "local", path: "/srv/app.db" });
        expect(requests[1].config).not.toHaveProperty("databases");
    });

    it("asks for a path in every row and refuses a file twice", () => {
        const problems = (paths: string[]) => {
            const config = { mode: "local", databases: paths.map((path) => ({ name: "", path })) };
            const result = buildConnectionFormSchema(sqlite).safeParse({ name: "App", adapterId: "sqlite", config });
            return result.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) ?? [];
        };
        expect(problems(["/a.db", "/b.db"])).toEqual([]);
        expect(problems([""])).toContain("config.databases.0.path: Database file is required");
        expect(problems(["/a.db", "/a.db"])).toEqual(["config.databases.1.path: This file is in the list already."]);
    });
});
