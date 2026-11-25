import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { searchMedia } from "../src/api/catalog";
import { SearchScreen } from "../src/features/library/SearchScreen";
import { defaultPreferences, emptyPreview } from "../src/lib/mediaDefinitions";
import type { CatalogPreview, SearchResponse, SearchResult } from "../src/types/media";
import { searchResult } from "./factories";

vi.mock("../src/api/catalog", () => ({ searchMedia: vi.fn() }));

// A manga volume found at a book provider.
const volume = (id: string, provider = "yes24", preview: Partial<CatalogPreview> = {}): SearchResult => searchResult({
  media_type: "book", title: `책 ${id}`, source: { provider, id, url: "" },
  classification: { automatic: "manga", basis: "goodsType" }, preview: { ...emptyPreview, ...preview }
});
const answer = (results: SearchResult[], page = 1, total_pages: number | null = 1, has_next = false, problems: SearchResponse["problems"] = []): SearchResponse =>
  ({ results, problems, pagination: { page, total_pages, has_next } });
const failing = [{ provider_key: "anilist", provider_name: "AniList", message: "잠시 응답 없음", code: "" as const }];

const onPageChange = vi.fn();
function show(page = 1) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SearchScreen
        library={[]} category="manga" onOpenCatalog={() => {}} onOpenDetail={() => {}} onPageChange={onPageChange}
        page={page} preferences={defaultPreferences} query="책"
      />
    </QueryClientProvider>
  );
}
const cards = () => screen.queryAllByRole("button", { name: /상세 보기/ });

beforeEach(() => {
  onPageChange.mockReset();
  vi.mocked(searchMedia).mockReset();
});

describe("검색 화면", () => {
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
