import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { searchMedia } from "../src/api/catalog";
import { getLibraryWorksPage } from "../src/api/library";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { AddListItemsDialog } from "../src/features/lists/ListItemsEditors";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { LibraryPage } from "../src/types/library";
import type { MediaListItem } from "../src/types/lists";
import type { SearchResponse } from "../src/types/media";
import { endInView } from "./endInView";
import { libraryItem, libraryRecord, searchResult } from "./factories";

vi.mock("../src/api/library", async (original) => ({ ...await original(), getLibraryWorksPage: vi.fn() }));
vi.mock("../src/api/catalog", async (original) => ({ ...await original(), searchMedia: vi.fn() }));

const work = (id: number, title: string) => libraryRecord({ id, item: { id, title, source: { provider: "tmdb", id: String(id), url: "" } } });
const page = (items: ReturnType<typeof work>[], nextOffset: number | null = null): LibraryPage => ({ items, next_offset: nextOffset });
const asked = () => vi.mocked(getLibraryWorksPage).mock.calls.map(([query, language, offset]) => [query, language, offset]);

const onChange = vi.fn();

function show(current: MediaListItem[] = [], picks: ReadonlyMap<string, boolean> = new Map()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DialogPresence>
        <AddListItemsDialog current={current} onChange={onChange} onClose={vi.fn()} picks={picks} preferences={defaultPreferences} />
      </DialogPresence>
    </QueryClientProvider>
  );
}

const listed = (id: number, title: string) => libraryItem({ id, title, source: { provider: "tmdb", id: String(id), url: "" } }) as unknown as MediaListItem;
const poster = (title: string) => screen.getByRole("button", { name: t("lists.items.addTitle", { title }) });

beforeEach(() => {
  vi.mocked(getLibraryWorksPage).mockReset();
  vi.mocked(searchMedia).mockReset();
  onChange.mockClear();
});

test("내 라이브러리 → 작품을 화면 언어의 제목순으로 묻고, 이미 담긴 작품은 눌린 포스터", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([work(1, "강"), work(2, "바다")]));
  show([listed(2, "바다")]);
  await screen.findByText("바다");
  expect(poster("바다")).toHaveAttribute("aria-pressed", "true");
  expect(poster("강")).toHaveAttribute("aria-pressed", "false");
  expect(asked()).toEqual([["", defaultPreferences.language, 0]]);
});

test("포스터 누름 → 안 담긴 작품은 담고, 담긴 작품은 다시 눌러 뺌", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([work(1, "강"), work(2, "바다")]));
  show([listed(2, "바다")]);
  await screen.findByText("바다");
  await userEvent.click(poster("강"));
  expect(onChange).toHaveBeenLastCalledWith({ kind: "library", work: expect.objectContaining({ id: 1 }) });
  await userEvent.click(poster("바다"));
  expect(onChange).toHaveBeenLastCalledWith({ kind: "remove", work: expect.objectContaining({ id: 2 }) });
});

test("저장 중인 선택 → 저장된 상태보다 앞서 보이고, 두 탭에서 같게 보임", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([work(1, "강"), work(2, "바다")]));
  vi.mocked(searchMedia).mockResolvedValue({ pagination: { page: 1, total_pages: 1, has_next: false }, results: [
    searchResult({ title: "강", source: { provider: "tmdb", id: "1", url: "" } })
  ], problems: [] });
  show([listed(2, "바다")], new Map([["tmdb:movie:1", true], ["tmdb:movie:2", false]]));
  await screen.findByText("바다");
  expect(poster("강")).toHaveAttribute("aria-pressed", "true");
  expect(poster("바다")).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(poster("강"));
  expect(onChange).toHaveBeenLastCalledWith({ kind: "remove", work: expect.objectContaining({ id: 1 }) });
  await searchAll("강");
  await screen.findByText("강");
  expect(poster("강")).toHaveAttribute("aria-pressed", "true");
});

test("제공처 ID가 빈 작품들 → 서로 섞이지 않고 담긴 작품만 눌린 포스터", async () => {
  const blank = (id: number, title: string) => libraryRecord({ id, item: { id, title, source: { provider: "manual", id: "", url: "" } } });
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([blank(1, "강"), blank(2, "바다")]));
  show([libraryItem({ id: 2, title: "바다", source: { provider: "manual", id: "", url: "" } }) as unknown as MediaListItem], new Map([["media:1", false]]));
  await screen.findByText("바다");
  expect(poster("바다")).toHaveAttribute("aria-pressed", "true");
  expect(poster("강")).toHaveAttribute("aria-pressed", "false");
});

test("전체 검색에서 이미 담긴 작품을 다시 누름 → 제공처 정보로 뺌", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([]));
  vi.mocked(searchMedia).mockResolvedValue({ pagination: { page: 1, total_pages: 1, has_next: false }, results: [
    searchResult({ title: "바다", media_type: "movie", source: { provider: "tmdb", id: "2", url: "" } }),
    searchResult({ title: "등대", media_type: "movie", source: { provider: "tmdb", id: "5", url: "" } })
  ], problems: [] });
  show([libraryItem({ id: 40, title: "바다", source: { provider: "tmdb", id: "2", url: "" } }) as unknown as MediaListItem]);
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.searchAll }));
  await userEvent.type(screen.getByRole("textbox", { name: ko.app.search.label }), "바다{Enter}");
  await screen.findByText("등대");
  expect(poster("바다")).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(poster("바다"));
  expect(onChange).toHaveBeenLastCalledWith({ kind: "remove", work: expect.objectContaining({ media_type: "movie", source: { provider: "tmdb", id: "2", url: "" } }) });
  expect(onChange.mock.lastCall?.[0].work).not.toHaveProperty("id");
  await userEvent.click(poster("등대"));
  expect(onChange).toHaveBeenLastCalledWith({ kind: "catalog", result: expect.objectContaining({ title: "등대" }) });
});

test("검색 → 입력이 멈춘 뒤 그 제목으로 묻고, 없으면 검색 결과 없음", async () => {
  vi.mocked(getLibraryWorksPage).mockImplementation(async (query) => page(query ? [] : [work(1, "강")]));
  show();
  await screen.findByText("강");
  await userEvent.type(screen.getByRole("textbox", { name: ko.lists.items.searchLibrary }), " 바다 ");
  expect(await screen.findByText(ko.lists.items.noResults)).toBeInTheDocument();
  expect(asked()).toEqual([["", defaultPreferences.language, 0], ["바다", defaultPreferences.language, 0]]);
});

test("새 검색이 오는 동안 → 보이던 작품을 흐리게 두고, 오면 바꿈", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  vi.mocked(getLibraryWorksPage).mockImplementation(async (query) => query ? (await held, page([work(2, "바다")])) : page([work(1, "강")]));
  show();
  await screen.findByText("강");
  await userEvent.type(screen.getByRole("textbox", { name: ko.lists.items.searchLibrary }), "바다");
  await waitFor(() => expect(asked()).toContainEqual(["바다", defaultPreferences.language, 0]));
  expect(screen.getByText("강").closest("[aria-busy]")).toHaveAttribute("aria-busy", "true");
  release();
  expect(await screen.findByText("바다")).toBeInTheDocument();
  expect(screen.getByText("바다").closest("[aria-busy]")).toBeNull();
});

test("전체 검색 탭에 다녀옴 → 라이브러리 검색어가 남음", async () => {
  vi.mocked(getLibraryWorksPage).mockImplementation(async (query) => page(query ? [work(2, "바다")] : [work(1, "강")]));
  show();
  await userEvent.type(await screen.findByRole("textbox", { name: ko.lists.items.searchLibrary }), "바다");
  await screen.findByText("바다");
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.searchAll }));
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.library }));
  expect(screen.getByRole("textbox", { name: ko.lists.items.searchLibrary })).toHaveValue("바다");
  expect(await screen.findByText("바다")).toBeInTheDocument();
  expect(screen.queryByText("강")).toBeNull();
});

test("결과 목록 → 포커스를 받아 키보드로 내릴 수 있음", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([work(1, "강")], 60));
  show();
  await screen.findByText("강");
  expect(screen.getByRole("region", { name: ko.lists.items.libraryResults })).toHaveAttribute("tabindex", "0");
});

test("검색 없이 작품 없음 → 라이브러리가 비었다는 안내", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([]));
  show();
  expect(await screen.findByText(ko.lists.items.emptyLibrary)).toBeInTheDocument();
});

test("끝이 보임 → 다음 페이지를 이어 받고, 실패하면 다시 시도로 그 페이지만", async () => {
  const scrollToEnd = endInView(false);
  vi.mocked(getLibraryWorksPage).mockResolvedValueOnce(page([work(1, "강")], 60)).mockRejectedValueOnce(new Error("작품을 불러오지 못했습니다"));
  show();
  await screen.findByText("강");
  await scrollToEnd();
  const retry = await screen.findByRole("button", { name: ko.app.retry });
  vi.mocked(getLibraryWorksPage).mockResolvedValueOnce(page([work(2, "바다")]));
  await userEvent.click(retry);
  expect(await screen.findByText("바다")).toBeInTheDocument();
  expect(asked()).toEqual([["", defaultPreferences.language, 0], ["", defaultPreferences.language, 60], ["", defaultPreferences.language, 60]]);
});

test("전체 검색의 끝이 보임 → 다음 페이지를 이어 받아 붙임", async () => {
  const scrollToEnd = endInView(false);
  const film = (id: number, title: string) => searchResult({ title, source: { provider: "tmdb", id: String(id), url: "" } });
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([]));
  vi.mocked(searchMedia)
    .mockResolvedValueOnce({ pagination: { page: 1, total_pages: 2, has_next: true }, results: [film(1, "등대 1부")], problems: [] })
    .mockResolvedValueOnce({ pagination: { page: 2, total_pages: 2, has_next: false }, results: [film(2, "등대 2부")], problems: [] });
  show();
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.searchAll }));
  await userEvent.type(screen.getByRole("textbox", { name: ko.app.search.label }), "등대{Enter}");
  await screen.findByText("등대 1부");
  await scrollToEnd();
  expect(await screen.findByText("등대 2부")).toBeInTheDocument();
  expect(screen.getByText("등대 1부")).toBeInTheDocument();
  expect(vi.mocked(searchMedia).mock.calls.map(([query, , , pageNumber]) => [query, pageNumber])).toEqual([["등대", 1], ["등대", 2]]);
});

const lighthouse = (id: number, title: string) => searchResult({ title, source: { provider: "tmdb", id: String(id), url: "" } });
const searchPage = (pageNumber: number, results: ReturnType<typeof lighthouse>[], hasNext: boolean, problems: SearchResponse["problems"] = []): SearchResponse =>
  ({ pagination: { page: pageNumber, total_pages: null, has_next: hasNext }, results, problems });
const searchedPages = () => vi.mocked(searchMedia).mock.calls.map(([, , , pageNumber]) => pageNumber);

async function searchAll(text: string) {
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.searchAll }));
  await userEvent.type(screen.getByRole("textbox", { name: ko.app.search.label }), `${text}{Enter}`);
}

test("전체 검색에서 탭을 다녀옴 → 다시 그린 목록의 끝을 지켜봄", async () => {
  const watched: Element[] = [];
  const Observer = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { observe(target: Element) { watched.push(target); } disconnect() {} } as unknown as typeof IntersectionObserver;
  onTestFinished(() => { globalThis.IntersectionObserver = Observer; });
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([]));
  vi.mocked(searchMedia).mockResolvedValue(searchPage(1, [lighthouse(1, "등대 1부")], true));
  show();
  await searchAll("등대");
  await screen.findByText("등대 1부");
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.library }));
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.searchAll }));
  await waitFor(() => expect(watched[watched.length - 1]?.isConnected).toBe(true));
});

test("일치하는 작품이 없는 페이지 → 저절로 더 읽지 않고, 더 찾아보기로 이어 읽음", async () => {
  endInView();
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([]));
  vi.mocked(searchMedia)
    .mockResolvedValueOnce(searchPage(1, [], true))
    .mockResolvedValueOnce(searchPage(2, [lighthouse(2, "등대 2부")], false));
  show();
  await searchAll("등대");
  expect(await screen.findByText(ko.lists.items.noMatchesYet)).toBeInTheDocument();
  expect(screen.queryByText(ko.lists.items.noResults)).toBeNull();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(searchedPages()).toEqual([1]);
  await userEvent.click(screen.getByRole("button", { name: ko.lists.items.searchMore }));
  expect(await screen.findByText("등대 2부")).toBeInTheDocument();
  expect(searchedPages()).toEqual([1, 2]);
});

test("제공처가 결과를 빠뜨림 → 경고의 다시 시도로 다시 물음", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([]));
  vi.mocked(searchMedia)
    .mockResolvedValueOnce(searchPage(1, [lighthouse(1, "등대 1부")], false, [{ provider_key: "anilist", provider_name: "AniList", code: "late", message: "" }]))
    .mockResolvedValueOnce(searchPage(1, [lighthouse(1, "등대 1부"), lighthouse(3, "등대 외전")], false));
  show();
  await searchAll("등대");
  await userEvent.click(await screen.findByRole("button", { name: ko.app.retry }));
  expect(await screen.findByText("등대 외전")).toBeInTheDocument();
  expect(searchedPages()).toEqual([1, 1]);
});

test("받아 둔 다른 검색으로 바꿈 → 목록을 새로 그려 맨 위부터", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([]));
  vi.mocked(searchMedia).mockImplementation(async (query) => searchPage(1, [lighthouse(query === "등대" ? 1 : 2, `${query} 결과`)], false));
  show();
  await searchAll("등대");
  await screen.findByText("등대 결과");
  const field = screen.getByRole("textbox", { name: ko.app.search.label });
  await userEvent.clear(field);
  await userEvent.type(field, "항구{Enter}");
  await screen.findByText("항구 결과");
  const harbour = screen.getByRole("region", { name: ko.lists.items.searchResults });
  await userEvent.clear(field);
  await userEvent.type(field, "등대{Enter}");
  await screen.findByText("등대 결과");
  expect(screen.getByRole("region", { name: ko.lists.items.searchResults })).not.toBe(harbour);
  expect(searchedPages()).toEqual([1, 1]);
});
