import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

import { searchMedia } from "../src/api/catalog";
import { SearchScreen } from "../src/features/library/SearchScreen";
import { defaultPreferences, emptyPreview } from "../src/lib/mediaDefinitions";
import { markLibraryChanged } from "../src/lib/libraryChanges";
import { queryKeys } from "../src/lib/queryKeys";
import type { CatalogPreview, SearchHit, SearchResponse, SearchResult } from "../src/types/media";
import { searchResult } from "./factories";

vi.mock("../src/api/catalog", () => ({ searchMedia: vi.fn() }));

// A manga volume found at a book provider.
const volume = (id: string, provider = "yes24", preview: Partial<CatalogPreview> = {}): SearchResult => searchResult({
  media_type: "book", title: `책 ${id}`, source: { provider, id, url: "" },
  classification: { automatic: "manga", basis: "goodsType" }, preview: { ...emptyPreview, ...preview }
});
const answer = (results: SearchHit[], page = 1, total_pages: number | null = 1, has_next = false, problems: SearchResponse["problems"] = []): SearchResponse =>
  ({ results, problems, pagination: { page, total_pages, has_next } });
const failing = [{ provider_key: "anilist", provider_name: "AniList", message: "잠시 응답 없음", code: "" as const }];

const onPageChange = vi.fn();
const onOpenEntry = vi.fn();
function show(page = 1) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SearchScreen
        category="manga" onOpenCatalog={() => {}} onOpenDetail={() => {}} onOpenEntry={onOpenEntry} onPageChange={onPageChange}
        page={page} preferences={defaultPreferences} query="책"
      />
    </QueryClientProvider>
  );
}
const cards = () => screen.queryAllByRole("button", { name: /상세 보기/ });

beforeEach(() => {
  onPageChange.mockReset();
  onOpenEntry.mockReset();
  vi.mocked(searchMedia).mockReset();
});

describe("검색 화면", () => {
  // Every state of a kept page, as one table: its word on which works are mine stands until the library changes here.
  test.each([
    ["변경 없음, 다시 받는 중", false, "pending", false],
    ["변경 없음, 다시 받기 실패", false, "fail", false],
    ["변경 없음, 오프라인", false, "offline", false],
    ["변경 뒤, 다시 받는 중", true, "pending", true],
    ["변경 뒤, 다시 받기 실패", true, "fail", true],
    ["변경 뒤, 오프라인", true, "offline", true]
  ] as const)("%s → 열기/추가 멈춤 %s, 멈추면 카드는 제공처 화면으로", async (_, changed, reading, stopped) => {
    // A work deleted since these results were read must not open its old address, nor one added be added again.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const owned = { id: 7, category: "manga" as const, slug: "책-1" };
    client.setQueryData(queryKeys.search.numbered("책", "manga", defaultPreferences.search_sources, 1), { ...answer([{ ...volume("1"), library_entry: owned }]), asked: 0 }, { updatedAt: 0 });
    if (changed) markLibraryChanged(client);
    if (reading === "offline") onlineManager.setOnline(false);
    vi.mocked(searchMedia).mockImplementation(() => reading === "fail" ? Promise.reject(new Error("검색하지 못했습니다")) : new Promise(() => {}));
    const onOpenCatalog = vi.fn();
    onTestFinished(() => onlineManager.setOnline(true));
    render(
      <QueryClientProvider client={client}>
        <SearchScreen category="manga" onOpenCatalog={onOpenCatalog} onOpenDetail={() => {}} onOpenEntry={onOpenEntry} onPageChange={onPageChange}
          page={1} preferences={defaultPreferences} query="책" />
      </QueryClientProvider>
    );
    // Offline, the read waits to go online and is never sent.
    if (reading !== "offline") await waitFor(() => expect(searchMedia).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole("button", { name: ko.library.search.open }).hasAttribute("disabled")).toBe(stopped);
    await userEvent.click(cards()[0]);
    expect(onOpenCatalog).toHaveBeenCalledTimes(stopped ? 1 : 0);
    expect(onOpenEntry).toHaveBeenCalledTimes(stopped ? 0 : 1);
  });

  test("라이브러리에 있는 결과 → 열기로 내 기록의 주소, 없는 결과 → 추가", async () => {
    const owned = { id: 7, category: "manga" as const, slug: "책-1" };
    vi.mocked(searchMedia).mockResolvedValue(answer([{ ...volume("1"), library_entry: owned }, { ...volume("2"), library_entry: null }]));
    show();
    await userEvent.click(await screen.findByRole("button", { name: ko.library.search.open }));
    expect(onOpenEntry).toHaveBeenCalledWith(owned);
    expect(screen.getByRole("button", { name: ko.detail.catalog.add })).toBeInTheDocument();
  });


  test("요청 → 검색어/종류/페이지 번호만 보냄", async () => {
    vi.mocked(searchMedia).mockResolvedValue(answer([volume("2")], 2, 5, true));
    show(2);
    await screen.findByText("책 2");
    expect(searchMedia).toHaveBeenCalledWith("책", "manga", expect.anything(), 2);
  });

  test("같은 작품 두 번 → 한 번만", async () => {
    vi.mocked(searchMedia).mockResolvedValue(answer([volume("2"), volume("2")], 2, 5, true));
    show(2);
    await screen.findByText("책 2");
    expect(cards()).toHaveLength(1);
  });

  test("제목 아래 → 검색 범위만, 결과 수는 없음", async () => {
    vi.mocked(searchMedia).mockResolvedValue(answer([volume("2")], 2, 5, true));
    show(2);
    expect(await screen.findByText(t("library.search.subtitle", { scope: ko.media.categories.manga }))).toBeInTheDocument();
    expect(screen.queryByText(/개 결과|페이지 ·/)).not.toBeInTheDocument();
  });

  test("페이지 버튼 → 페이지 이동 요청", async () => {
    vi.mocked(searchMedia).mockResolvedValue(answer([volume("2")], 2, 5, true));
    show(2);
    await userEvent.click(await screen.findByRole("button", { name: "5페이지" }));
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(5);
  });

  describe("결과 없음", () => {
    test.each([
      ["다음 페이지 있음", answer([], 2, 5, true), 2, ko.library.search.noPageMatches],
      ["첫 페이지", answer([], 1, 0, false), 1, ko.lists.items.noResults],
      ["끝을 지난 페이지", answer([], 10, 3, false), 10, ko.library.search.emptyPage]
    ])("%s → 그에 맞는 안내", async (_, response, page, notice) => {
      vi.mocked(searchMedia).mockResolvedValue(response);
      show(page);
      expect(await screen.findByText(new RegExp(notice))).toBeInTheDocument();
    });
  });

  describe("제공처 실패", () => {
    test("모두 실패 → 다시 시도만, 결과 없음/다음 페이지 안내 없음", async () => {
      vi.mocked(searchMedia).mockResolvedValue(answer([], 1, null, false, failing));
      show();
      expect(await screen.findByRole("button", { name: ko.app.retry })).toBeInTheDocument();
      expect(screen.queryByText(new RegExp([ko.lists.items.noResults, ko.library.search.noPageMatches].join("|")))).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: ko.common.pagination.next })).not.toBeInTheDocument();
    });

    test("다시 시도 → 다시 검색", async () => {
      vi.mocked(searchMedia).mockResolvedValue(answer([], 1, null, false, failing));
      show();
      await userEvent.click(await screen.findByRole("button", { name: ko.app.retry }));
      expect(searchMedia).toHaveBeenCalledTimes(2);
    });

    test("일부 실패 → 받은 결과와 다음 페이지 유지", async () => {
      vi.mocked(searchMedia).mockResolvedValue(answer([volume("1")], 2, null, true, failing));
      show(2);
      expect(await screen.findByText("책 1")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: ko.common.pagination.next })).toBeEnabled();
      expect(screen.getByRole("button", { name: ko.app.retry })).toBeInTheDocument();
    });

    test("결과가 남은 채 다시 읽기 실패 → 다시 읽는 동안 다시 시도 잠금", async () => {
      vi.mocked(searchMedia)
        .mockResolvedValueOnce(answer([volume("1")], 1, 1, false, failing))
        .mockRejectedValueOnce(new Error("검색 실패"))
        .mockReturnValueOnce(new Promise(() => {}));
      show();
      await userEvent.click(await screen.findByRole("button", { name: ko.app.retry }));
      expect(await screen.findByText("검색 실패")).toBeInTheDocument();

      const [retry] = screen.getAllByRole<HTMLButtonElement>("button", { name: ko.app.retry });
      await userEvent.click(retry);

      // The failure stays up beside the kept results, so a second click would start the read over.
      await waitFor(() => expect(retry.disabled).toBe(true));
      expect(screen.queryByText("검색 실패") !== null).toBe(true);
      expect(searchMedia).toHaveBeenCalledTimes(3);
    });

    test("요청 실패 → 오류와 다시 시도, 이전 페이지로", async () => {
      vi.mocked(searchMedia).mockRejectedValue(new Error("검색 실패"));
      show(3);
      expect(await screen.findByText("검색 실패")).toBeInTheDocument();
      expect(cards()).toHaveLength(0);
      await userEvent.click(screen.getByRole("button", { name: ko.common.pagination.previous }));
      expect(onPageChange).toHaveBeenCalledExactlyOnceWith(2);
    });
  });

  describe("결과 카드 요약", () => {
    test("제공처 하나 → 요약에는 숨기고 카드 이름에는 제공처", async () => {
      vi.mocked(searchMedia).mockResolvedValue(answer([{ ...volume("1", "yes24", { creators: ["가상 작가"], edition: "기타" }), release_year: 2026 }]));
      show();
      expect(await screen.findByText("가상 작가 · 2026")).toBeInTheDocument();
      expect(cards()[0]).toHaveAccessibleName("책 1 상세 보기 · 가상 작가 · 2026 · YES24");
    });

    test("제공처 여럿 → 요약마다 제공처", async () => {
      vi.mocked(searchMedia).mockResolvedValue(answer([volume("1", "yes24", { creators: ["저자"] }), volume("2", "kakao-books")]));
      show();
      expect(await screen.findByText("저자 · YES24")).toBeInTheDocument();
      expect(screen.getByText("Kakao Books")).toBeInTheDocument();
    });

    test("요약 정보 없음 → 채울 말 없이 카드 이름에 제공처만", async () => {
      vi.mocked(searchMedia).mockResolvedValue(answer([volume("1")]));
      show();
      await screen.findByText("책 1");
      expect(cards()[0]).toHaveAccessibleName("책 1 상세 보기 · YES24");
      expect(screen.queryByText(/정보 없음|미상|undefined/)).not.toBeInTheDocument();
    });
  });
});
