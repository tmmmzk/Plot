import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { getLibraryPage, type LibraryView } from "../src/api/library";
import { VirtualPosterGrid } from "../src/components/poster/VirtualPosterGrid";
import { useLibraryPages } from "../src/features/library/useLibraryPages";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";
import type { LibraryPage } from "../src/types/library";
import { libraryRecord } from "./factories";

vi.mock("../src/api/library");

const view: LibraryView = { category: "anime", sort: "recent", grouping: "status", duplicates: "latest", locale: "ko-KR", query: "" };
const card = (id: number) => libraryRecord({ id, item: { id: 100 + id, media_type: "anime" } });
const pageSize = 2;

let client: QueryClient;
afterEach(() => {
  client?.clear();
  vi.mocked(getLibraryPage).mockReset();
});

// A server holding the view's cards in `order`, cut into pages of two; a page can be held until the test lets it go.
function server(order: number[]) {
  const held: { offset: number; release: () => void }[] = [];
  const state = { order, hold: false };
  vi.mocked(getLibraryPage).mockImplementation(async (_view, offset) => {
    if (state.hold) await new Promise<void>((release) => held.push({ offset, release }));
    const ids = state.order.slice(offset, offset + pageSize);
    const page: LibraryPage = { items: ids.map(card), next_offset: offset + pageSize < state.order.length ? offset + pageSize : null };
    return page;
  });
  return { state, held, offsets: () => vi.mocked(getLibraryPage).mock.calls.map(([, offset]) => offset) };
}

function renderPages() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useLibraryPages(view), { wrapper });
}

describe("라이브러리 페이지 이어 받기", () => {
  test("고친 뒤 처음부터 다시 받는 중 끝에 닿음 → 다시 받기를 끊지 않고, 끝나면 이어 받아 모든 카드가 한 번씩", async () => {
    const { state, held, offsets } = server([1, 2, 3, 4, 5]);
    const { result } = renderPages();
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual([1, 2]));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual([1, 2, 3, 4]));

    // Card 5 moves to the front, and the loaded pages are read again from the start.
    state.order = [5, 1, 2, 3, 4];
    state.hold = true;
    act(() => void client.invalidateQueries({ queryKey: queryKeys.library.pageRoot }));
    await waitFor(() => expect(held).toHaveLength(1));
    const before = offsets().length;
    act(() => result.current.loadMore());
    expect(offsets()).toHaveLength(before);

    state.hold = false;
    act(() => held.shift()!.release());
    await waitFor(() => expect(result.current.query.isFetching).toBe(false));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.query.hasNextPage).toBe(false));
    expect(result.current.rows.map((row) => row.id)).toEqual([5, 1, 2, 3, 4]);
  });

  test("다음 페이지 실패 → 같은 자리에 머물러도 다시 요청하지 않음", async () => {
    server([1, 2, 3]);
    const { result } = renderPages();
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    vi.mocked(getLibraryPage).mockRejectedValue(new Error("down"));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.query.isFetchNextPageError).toBe(true));
    const calls = vi.mocked(getLibraryPage).mock.calls.length;

    act(() => result.current.loadMore());
    act(() => result.current.loadMore());

    expect(vi.mocked(getLibraryPage).mock.calls).toHaveLength(calls);
  });

  test("고친 뒤 다시 받기가 실패 → 옛 순서에 새 순서의 페이지를 붙이지 않고, 다시 시도하면 처음부터", async () => {
    const { state, offsets } = server([1, 2, 3, 4, 5]);
    const { result } = renderPages();
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.rows).toHaveLength(4));

    state.order = [5, 1, 2, 3, 4];
    vi.mocked(getLibraryPage).mockRejectedValueOnce(new Error("down"));
    await act(() => client.invalidateQueries({ queryKey: queryKeys.library.pageRoot }));
    await waitFor(() => expect(result.current.query.isError).toBe(true));
    const calls = offsets().length;
    act(() => result.current.loadMore());
    expect(offsets()).toHaveLength(calls);

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.query.isError).toBe(false));
    expect(offsets().slice(calls)).toEqual([0, 2]);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual([5, 1, 2, 3, 4]));
  });

  test("다른 분류로 옮긴 카드와 두 번 온 카드 → 한 번만, 이 분류 것만", async () => {
    vi.mocked(getLibraryPage).mockResolvedValue({
      items: [card(1), libraryRecord({ id: 2, item: { id: 102, media_type: "book" } }), card(1), card(3)], next_offset: null
    });
    const { result } = renderPages();
    await waitFor(() => expect(result.current.rows.map((row) => row.id)).toEqual([1, 3]));
    expect(result.current.empty).toBe(false);
  });
});

// The pages under the grid that asks for them, as the category screen puts them. jsdom lays the grid out in one column
// and gives rows no height, so its end is always in view; how far a page pushes the end is checked in a browser.
function Screen() {
  const { query, rows, loadMore } = useLibraryPages(view);
  return query.data ? <VirtualPosterGrid groups={[{ key: "all", items: rows }]} preferences={defaultPreferences} showDateMetadata={false} showPlaythrough={false} showStatusIcon={false} showStatusSummary={false} onOpenDetail={() => undefined} onReachEnd={loadMore} /> : null;
}
function renderGrid(pages: LibraryPage[]) {
  pages.forEach((page) => vi.mocked(getLibraryPage).mockResolvedValueOnce(page));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Screen /></QueryClientProvider>);
  return () => vi.mocked(getLibraryPage).mock.calls.map(([, offset]) => offset);
}

describe("목록 끝에서 이어 받기", () => {
  test("보여 줄 카드가 없는 페이지가 잇따름 → 그릴 카드가 없어도 카드가 나올 때까지", async () => {
    const offsets = renderGrid([{ items: [], next_offset: 2 }, { items: [], next_offset: 4 }, { items: [card(3)], next_offset: null }]);
    await waitFor(() => expect(offsets()).toEqual([0, 2, 4]));
  });

  test("끝이 보이는데 이미 받은 카드만 온 페이지 → 다음 페이지까지", async () => {
    const offsets = renderGrid([{ items: [card(1), card(2)], next_offset: 2 }, { items: [card(1), card(2)], next_offset: 4 }, { items: [card(3)], next_offset: null }]);
    await waitFor(() => expect(offsets()).toEqual([0, 2, 4]));
  });
});
