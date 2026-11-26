import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { apiFetch } from "../src/api/client";
import { CategoryScreen } from "../src/features/library/CategoryScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { libraryRecord } from "./factories";

vi.mock("../src/api/client", async (original) => ({ ...await original<typeof import("../src/api/client")>(), apiFetch: vi.fn() }));

const lighthouse = libraryRecord({ id: 1, item: { id: 101, title: "등대지기의 밤", media_type: "anime" } });

// A server holding the given anime cards; a title search finds the cards whose title holds it.
function server(cards: typeof lighthouse[]) {
  vi.mocked(apiFetch).mockImplementation(async (path: string) => {
    const url = new URL(path, "http://plot.test");
    if (url.pathname.endsWith("/counts")) return { anime: { cards: cards.length, records: cards.length } };
    const query = url.searchParams.get("q") ?? "";
    return { items: cards.filter((card) => card.item.title.includes(query)), next_offset: null };
  });
  // The last page asked for.
  return () => vi.mocked(apiFetch).mock.calls.map(([path]) => new URL(path, "http://plot.test")).filter((url) => url.pathname.endsWith("/page")).reverse()[0];
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><CategoryScreen category="anime" preferences={defaultPreferences} onOpenDetail={vi.fn()} onOpenDiscover={vi.fn()} /></QueryClientProvider>);
}

afterEach(() => vi.mocked(apiFetch).mockReset());

test("제목을 입력 → 잠시 뒤 그 검색어로 첫 페이지부터, 맞는 작품이 없으면 분류가 빈 것과 다른 안내", async () => {
  const lastPage = server([lighthouse]);
  renderScreen();
  await screen.findByText("등대지기의 밤");
  // jsdom applies no styles, so the box beside the selects and the one under the heading are both there; one state.
  const [search, folded] = screen.getAllByRole("searchbox", { name: "애니메이션 제목 검색" });

  fireEvent.change(search, { target: { value: "  등대  " } });
  expect((folded as HTMLInputElement).value).toBe("  등대  ");
  await waitFor(() => expect(lastPage()?.searchParams.get("q")).toBe("등대"));
  expect(lastPage()?.searchParams.get("offset")).toBe("0");
  expect(screen.getByText("등대지기의 밤")).toBeTruthy();

  fireEvent.change(search, { target: { value: "항구" } });
  expect(await screen.findByText(ko.library.category.noMatches)).toBeTruthy();
  expect(screen.queryByText("애니메이션 라이브러리가 비어 있습니다")).toBeNull();
  // Clearing the search reads the whole category again, without a `q`.
  fireEvent.change(search, { target: { value: "" } });
  await screen.findByText("등대지기의 밤");
  expect(lastPage()?.searchParams.has("q")).toBe(false);
});

test("분류가 비어 있음 → 검색 칸 없이 빈 분류 안내", async () => {
  server([]);
  renderScreen();
  expect(await screen.findByText("애니메이션 라이브러리가 비어 있습니다")).toBeTruthy();
  expect(screen.queryByRole("searchbox")).toBeNull();
});
