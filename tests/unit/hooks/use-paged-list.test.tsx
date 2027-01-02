import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, renderHook } from "@testing-library/react";
import { usePagedList, type PagedQuery } from "@/hooks/use-paged-list";

describe("a paged list that loads from the server", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("asks for the first page at once and says when it arrived", async () => {
        const load = vi.fn(async (_query: PagedQuery) => ({ rows: ["a", "b"], total: 2 }));
        const { result } = renderHook(() => usePagedList<string>({ load, enabled: true, pollMs: 0 }));

        expect(result.current.loaded).toBe(false);
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });

        expect(load).toHaveBeenCalledTimes(1);
        expect(result.current.loaded).toBe(true);
        expect(result.current.rows).toEqual(["a", "b"]);
    });

    it("loads another page, other rows per page and a picked filter without waiting", async () => {
        const load = vi.fn(async (_query: PagedQuery) => ({ rows: [], total: 100 }));
        const { result } = renderHook(() => usePagedList<string>({ load, enabled: true, pollMs: 0 }));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        // A search that was typed before must not slow down the pages of its result.
        act(() => result.current.onColumnFiltersChange([{ id: "run", value: "nightly" }]));
        await act(async () => { await vi.advanceTimersByTimeAsync(250); });
        expect(load).toHaveBeenCalledTimes(2);

        act(() => result.current.setPagination((previous) => ({ ...previous, pageIndex: 1 })));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(load.mock.lastCall?.[0].pagination.pageIndex).toBe(1);

        act(() => result.current.setPagination({ pageIndex: 0, pageSize: 10 }));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(load.mock.lastCall?.[0].pagination.pageSize).toBe(10);

        act(() => result.current.onColumnFiltersChange([{ id: "run", value: "nightly" }, { id: "status", value: ["Failed"] }]));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(load).toHaveBeenCalledTimes(5);
    });

    it("asks once when a quick filter also leads back to the first page", async () => {
        const asked: string[] = [];
        const loads = Object.fromEntries(["all", "failed"].map((quick) => [quick, async ({ pagination }: PagedQuery) => {
            asked.push(`${quick} ${pagination.pageIndex}`);
            return { rows: [], total: 100 };
        }]));
        const { result, rerender } = renderHook(({ quick }) => {
            const list = usePagedList<string>({ load: loads[quick], enabled: true, pollMs: 0 });
            const { setPagination } = list;
            useEffect(() => setPagination((previous) => ({ ...previous, pageIndex: 0 })), [quick, setPagination]);
            return list;
        }, { initialProps: { quick: "all" } });
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        act(() => result.current.setPagination((previous) => ({ ...previous, pageIndex: 2 })));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });

        rerender({ quick: "failed" });
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(asked).toEqual(["all 0", "all 2", "failed 0"]);
    });

    it("waits briefly while someone types in the search, which changes the filters on every key", async () => {
        const load = vi.fn(async (_query: PagedQuery) => ({ rows: [], total: 0 }));
        const { result } = renderHook(() => usePagedList<string>({ load, enabled: true, pollMs: 0 }));
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });

        act(() => result.current.onColumnFiltersChange([{ id: "run", value: "nightly" }]));
        await act(async () => { await vi.advanceTimersByTimeAsync(100); });
        expect(load).toHaveBeenCalledTimes(1);

        await act(async () => { await vi.advanceTimersByTimeAsync(200); });
        expect(load).toHaveBeenCalledTimes(2);
    });

    it("counts as loaded after a failed first page too, so the table does not wait forever", async () => {
        const load = vi.fn(async (_query: PagedQuery): Promise<{ rows: string[]; total: number }> => {
            throw new Error("The runs request failed with 500");
        });
        const { result } = renderHook(() => usePagedList<string>({ load, enabled: true, pollMs: 0 }));

        await act(async () => { await vi.advanceTimersByTimeAsync(0); });

        expect(result.current.loaded).toBe(true);
        expect(result.current.rows).toEqual([]);
    });
});
