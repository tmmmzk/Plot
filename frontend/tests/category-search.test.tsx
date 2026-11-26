import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { apiFetch } from "../src/api/client";
import { CategoryScreen } from "../src/features/library/CategoryScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";
import { libraryRecord } from "./factories";

vi.mock("../src/api/client", async (original) => ({ ...await original<typeof import("../src/api/client")>(), apiFetch: vi.fn() }));

const lighthouse = libraryRecord({ id: 1, item: { id: 101, title: "등대지기의 밤", media_type: "anime" } });
const emptyTitle = "애니메이션 라이브러리가 비어 있습니다";
// The notice on the screen, not the search box's status line that reads the same words out.
const onScreen = { ignore: "script, style, [role=status]" };

// A server holding the given anime cards; a title search finds the cards whose title holds it. A held search waits.
function server(cards: typeof lighthouse[]) {
  const held: Array<() => void> = [];
  const state = { hold: false };
  vi.mocked(apiFetch).mockImplementation(async (path: string) => {
    const url = new URL(path, "http://plot.test");
    if (url.pathname.endsWith("/counts")) return { anime: { cards: cards.length, records: cards.length } };
    if (state.hold) await new Promise<void>((release) => held.push(release));
    const query = url.searchParams.get("q") ?? "";
    return { items: cards.filter((card) => card.item.title.includes(query)), next_offset: null };
  });
  // The last page asked for.
  const lastPage = () => vi.mocked(apiFetch).mock.calls.map(([path]) => new URL(path, "http://plot.test")).filter((url) => url.pathname.endsWith("/page")).reverse()[0];
  return { lastPage, state, held };
}

// The screen under an address that keeps its search, as the app's navigation does; `address` changes it from outside.
const address: { query: string; set: (query: string) => void; changes: string[] } = { query: "", set: () => undefined, changes: [] };
function Screen({ initial }: { initial: string }) {
  const [query, setQuery] = useState(initial);
  address.query = query;
  address.set = setQuery;
  return <CategoryScreen category="anime" preferences={defaultPreferences} searchText={query} onOpenDetail={vi.fn()} onOpenDiscover={vi.fn()} onSearchTextChange={(next) => { address.changes.push(next); setQuery(next); }} />;
}

let client: QueryClient;
function renderScreen(initial = "") {
  address.changes = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Screen initial={initial} /></QueryClientProvider>);
  // jsdom applies no styles, so the box beside the selects and the one under the heading are both there; one state.
  return () => screen.getAllByRole("searchbox", { name: "애니메이션 제목 검색" })[0];
}

afterEach(() => {
  client?.clear();
  vi.mocked(apiFetch).mockReset();
});

test("제목을 입력 → 잠시 뒤 주소와 첫 페이지가 그 검색어로, 맞는 작품이 없으면 분류가 빈 것과 다른 안내", async () => {
  const { lastPage } = server([lighthouse]);
  const box = renderScreen();
  await screen.findByText("등대지기의 밤");

  fireEvent.change(box(), { target: { value: "  등대  " } });
  expect(address.query).toBe("  등대  ");
  await waitFor(() => expect(lastPage()?.searchParams.get("q")).toBe("등대"));
  expect(lastPage()?.searchParams.get("offset")).toBe("0");
  expect(screen.getByText("등대지기의 밤")).toBeTruthy();

  fireEvent.change(box(), { target: { value: "항구" } });
  expect(await screen.findByText(ko.library.category.noMatches, onScreen)).toBeTruthy();
  expect(screen.queryByText(emptyTitle)).toBeNull();
  fireEvent.change(box(), { target: { value: "" } });
  await screen.findByText("등대지기의 밤");
  expect(lastPage()?.searchParams.has("q")).toBe(false);
  expect(address.changes).toEqual(["  등대  ", "항구", ""]);
});

test("주소에 검색어가 있음(상세에서 돌아올 때 등) → 그 검색어로 칸과 목록을 바로 엶", async () => {
  const { lastPage } = server([lighthouse]);
  const box = renderScreen("항구");
  expect((box() as HTMLInputElement).value).toBe("항구");
  await screen.findByText(ko.library.category.noMatches, onScreen);
  expect(lastPage()?.searchParams.get("q")).toBe("항구");
  expect(address.changes).toEqual([]);
});

test("입력하자마자 같은 분류의 링크로 주소에서 검색어가 빠짐 → 칸을 비우고 전체 목록, 치던 검색어로 되돌리지 않음", async () => {
  server([lighthouse]);
  const box = renderScreen("항구");
  await screen.findByText(ko.library.category.noMatches, onScreen);
  fireEvent.change(box(), { target: { value: "항구 등" } });

  act(() => address.set(""));
  expect((box() as HTMLInputElement).value).toBe("");
  await screen.findByText("등대지기의 밤");
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(address.query).toBe("");
  expect(address.changes).toEqual(["항구 등"]);
});

test("결과 없던 검색을 지우고 전체 목록을 다시 받는 중 → 빈 분류 안내 없이 받는 중 표시", async () => {
  const { state, held } = server([lighthouse]);
  const box = renderScreen("항구");
  await screen.findByText(ko.library.category.noMatches, onScreen);
  // The whole category's pages are no longer kept, so its answer has to come again.
  client.removeQueries({ queryKey: queryKeys.library.pageRoot, predicate: (query) => !(query.queryKey[2] as { query: string }).query });
  state.hold = true;

  fireEvent.change(box(), { target: { value: "" } });
  await waitFor(() => expect(held).toHaveLength(1));
  expect(screen.queryByText(emptyTitle)).toBeNull();
  expect(screen.queryByText(ko.library.category.noMatches, onScreen)).toBeNull();
  expect(screen.getAllByRole("searchbox").length).toBeGreaterThan(0);

  state.hold = false;
  act(() => held.shift()!());
  await screen.findByText("등대지기의 밤");
});

test("검색어를 고치는 중 → 이전 검색의 안내는 바로 내리고, 카드는 새 결과가 올 때까지 흐리게", async () => {
  server([lighthouse]);
  const box = renderScreen("항구");
  await screen.findByText(ko.library.category.noMatches, onScreen);
  fireEvent.change(box(), { target: { value: "등" } });
  expect(screen.queryByText(ko.library.category.noMatches, onScreen)).toBeNull();
  expect(screen.getAllByRole("status").every((status) => !status.textContent)).toBe(true);

  await screen.findByText("등대지기의 밤");
  fireEvent.change(box(), { target: { value: "등대" } });
  expect(document.querySelector("[aria-busy=true]")?.textContent).toContain("등대지기의 밤");
  await waitFor(() => expect(document.querySelector("[aria-busy=true]")).toBeNull());
});

test("한글을 조합하는 동안 멈춤 → 조합이 끝난 뒤에야 검색", async () => {
  const { lastPage } = server([lighthouse]);
  const box = renderScreen();
  await screen.findByText("등대지기의 밤");
  fireEvent.compositionStart(box());
  fireEvent.change(box(), { target: { value: "드" } });
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(lastPage()?.searchParams.has("q")).toBe(false);

  fireEvent.change(box(), { target: { value: "등" } });
  fireEvent.compositionEnd(box());
  await waitFor(() => expect(lastPage()?.searchParams.get("q")).toBe("등"));
});

test("맞는 작품이 없음 → 검색 칸의 상태 줄이 읽어 줌", async () => {
  server([lighthouse]);
  renderScreen("항구");
  await screen.findByText(ko.library.category.noMatches, onScreen);
  expect(screen.getAllByRole("status").some((status) => status.textContent === ko.library.category.noMatches)).toBe(true);
});

test("분류가 비어 있음 → 검색 칸 없이 빈 분류 안내", async () => {
  server([]);
  renderScreen();
  expect(await screen.findByText(emptyTitle)).toBeTruthy();
  expect(screen.queryByRole("searchbox")).toBeNull();
});

test("빈 분류를 검색어 든 주소로 엶 → 맞는 작품이 없다는 안내가 아니라 빈 분류 안내", async () => {
  server([]);
  renderScreen("등대");
  expect(await screen.findByText(emptyTitle)).toBeTruthy();
  expect(screen.queryByText(ko.library.category.noMatches, onScreen)).toBeNull();
  expect(screen.queryByRole("searchbox")).toBeNull();
});
