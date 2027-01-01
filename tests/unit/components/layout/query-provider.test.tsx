/** What a page shows is read again after a change, once for everyone who says so at the same time. */
import { useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => {
    const router = { refresh: () => refresh() };
    return { useRouter: () => router };
});

import { pagesChanged } from "@/client/page-changes";
import { PAGE_KEY } from "@/client/pages";
import { QueryProvider } from "@/client/query-provider";

const read = vi.fn(async () => read.mock.calls.length);

function Page() {
    const { data } = useQuery({ queryKey: [...PAGE_KEY, "acme", "jobs"], queryFn: read });
    return <p>Read {data ?? 0}</p>;
}

describe("a change of what the pages show", () => {
    beforeEach(() => vi.clearAllMocks());

    it("has the open page read its data again, once for the action and the component that called it", async () => {
        render(<QueryProvider><Page /></QueryProvider>);
        expect(await screen.findByText("Read 1")).toBeInTheDocument();
        act(() => {
            pagesChanged();
            pagesChanged();
        });
        expect(await screen.findByText("Read 2")).toBeInTheDocument();
        expect(read).toHaveBeenCalledTimes(2);
        expect(refresh).toHaveBeenCalledTimes(1);
    });
});
