import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { getLibraryWorksPage } from "../src/api/library";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { AddListItemsDialog } from "../src/features/lists/ListItemsEditors";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { LibraryPage } from "../src/types/library";
import type { MediaListItem } from "../src/types/lists";
import { endInView } from "./endInView";
import { libraryItem, libraryRecord } from "./factories";

vi.mock("../src/api/library", async (original) => ({ ...await original(), getLibraryWorksPage: vi.fn() }));

const work = (id: number, title: string) => libraryRecord({ id, item: { id, title, source: { provider: "tmdb", id: String(id), url: "" } } });
const page = (items: ReturnType<typeof work>[], nextOffset: number | null = null): LibraryPage => ({ items, next_offset: nextOffset });
const asked = () => vi.mocked(getLibraryWorksPage).mock.calls.map(([query, locale, offset]) => [query, locale, offset]);

function show(current: MediaListItem[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DialogPresence>
        <AddListItemsDialog current={current} onAddCatalog={vi.fn()} onAddLibrary={vi.fn()} onClose={vi.fn()} pendingKey="" preferences={defaultPreferences} />
      </DialogPresence>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(getLibraryWorksPage).mockReset();
});

test("내 라이브러리 → 작품을 화면 언어의 제목순으로 묻고, 이미 담긴 작품은 담김", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([work(1, "강"), work(2, "바다")]));
  show([libraryItem({ id: 2, title: "바다", source: { provider: "tmdb", id: "2", url: "" } }) as unknown as MediaListItem]);
  expect(await screen.findByRole("button", { name: t("lists.items.alreadyAdded", { title: "바다" }) })).toBeDisabled();
  expect(screen.getByRole("button", { name: t("lists.items.addTitle", { title: "강" }) })).toBeEnabled();
  expect(asked()).toEqual([["", defaultPreferences.locale, 0]]);
});

test("검색 → 입력이 멈춘 뒤 그 제목으로 묻고, 없으면 검색 결과 없음", async () => {
  vi.mocked(getLibraryWorksPage).mockImplementation(async (query) => page(query ? [] : [work(1, "강")]));
  show();
  await screen.findByText("강");
  await userEvent.type(screen.getByRole("textbox", { name: ko.lists.items.searchLibrary }), " 바다 ");
  expect(await screen.findByText(ko.lists.items.noResults)).toBeInTheDocument();
  expect(asked()).toEqual([["", defaultPreferences.locale, 0], ["바다", defaultPreferences.locale, 0]]);
});

test("새 검색이 오는 동안 → 보이던 작품을 흐리게 두고, 오면 바꿈", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  vi.mocked(getLibraryWorksPage).mockImplementation(async (query) => query ? (await held, page([work(2, "바다")])) : page([work(1, "강")]));
  show();
  await screen.findByText("강");
  await userEvent.type(screen.getByRole("textbox", { name: ko.lists.items.searchLibrary }), "바다");
  await waitFor(() => expect(asked()).toContainEqual(["바다", defaultPreferences.locale, 0]));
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

test("보이는 작품이 모두 담김 → 결과 목록이 포커스를 받아 키보드로 내릴 수 있음", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue(page([work(1, "강")], 60));
  show([libraryItem({ id: 1, title: "강", source: { provider: "tmdb", id: "1", url: "" } }) as unknown as MediaListItem]);
  expect(await screen.findByRole("button", { name: t("lists.items.alreadyAdded", { title: "강" }) })).toBeDisabled();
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
  expect(asked()).toEqual([["", defaultPreferences.locale, 0], ["", defaultPreferences.locale, 60], ["", defaultPreferences.locale, 60]]);
});
