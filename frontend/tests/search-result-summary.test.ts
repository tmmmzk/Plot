import { describe, expect, test } from "vitest";

import { getSearchResultSummary } from "../src/features/library/searchResultSummary";
import { getMediaByline } from "../src/lib/mediaByline";
import { emptyPreview } from "../src/lib/mediaDefinitions";
import type { CatalogPreview, SearchResult } from "../src/types/media";
import { searchResult } from "./factories";

// A manga volume found as a book, whose card previews its author, as book providers send them.
function volume({ preview = {}, ...overrides }: Partial<Omit<SearchResult, "preview">> & { preview?: Partial<CatalogPreview> } = {}) {
  return searchResult({
    media_type: "book", title: "가상 만화 15", release_year: 2026, source: { provider: "national-library-korea", id: "1", url: "" },
    classification: { automatic: "manga", basis: "goodsType" }, ...overrides,
    preview: { ...emptyPreview, creators: ["가상 작가"], ...preview }
  });
}
const asBook = { classification: { automatic: "book", basis: "goodsType" } } as const;

describe("검색 결과 요약", () => {
  test.each(["기타", "무선제본", "양장본", "양장", "PDF", "EPUB", "Paperback", "Hardcover", "일반판"])("흔한 판본 문구 %s → 숨김", (edition) => {
    expect(getSearchResultSummary(volume({ preview: { edition } }), "manga")).toBe("가상 작가 · 2026");
  });

  test.each(["개정판", "증보판", "큰글자도서", "큰 글씨 책", "합본", "축약판", "Large Print", "Revised Edition"])("의미 있는 판본 문구 %s → 맨 앞", (edition) => {
    expect(getSearchResultSummary(volume({ preview: { edition } }), "manga")).toBe(`${edition} · 가상 작가 · 2026`);
  });

  test("전체 검색 → 카테고리 표시", () => {
    expect(getSearchResultSummary(volume(), "")).toBe("만화 · 가상 작가 · 2026");
  });

  test("고른 탭과 다른 카테고리 → 카테고리 표시", () => {
    expect(getSearchResultSummary(volume(asBook), "manga")).toBe("도서 · 가상 작가 · 2026");
  });

  test("연 탭의 카테고리로 보는 결과 → 카테고리 숨김", () => {
    expect(getSearchResultSummary(volume({ ...asBook, context_category: "manga" }), "manga")).toBe("가상 작가 · 2026");
  });

  test("여러 제공처 결과 → 제공처 표시", () => {
    expect(getSearchResultSummary(volume(), "manga", true)).toBe("가상 작가 · 2026 · 국립중앙도서관");
  });

  test("제목/원제와 겹치는 판본 문구 → 띄어쓰기/대소문자 무시하고 숨김", () => {
    const repeated = volume({ title: "THE STORY (Revised Edition)", original_title: "The Story", preview: { creators: [], edition: "Revised  Edition" } });
    expect(getSearchResultSummary(repeated, "manga")).toBe("2026");
  });

  test("저자와 같은 판본 문구 → 한 번만", () => {
    expect(getSearchResultSummary(volume({ preview: { creators: ["합본"], edition: "합본" } }), "manga")).toBe("합본 · 2026");
  });

  test.each([
    ["가상 만화", "15", "15권 · 가상 작가 · 2026"],
    ["가상 만화 15", "15", "가상 작가 · 2026"],
    ["가상 만화 15", "1", "1권 · 가상 작가 · 2026"],
    ["가상 만화 08", "8권", "가상 작가 · 2026"]
  ])("제목 %s + 권 %s → %s", (title, volumeNumber, summary) => {
    expect(getSearchResultSummary(volume({ title, preview: { volume: volumeNumber } }), "manga")).toBe(summary);
  });

  describe("게임", () => {
    const bundle = (game_type: string | null) => searchResult({
      media_type: "game", title: "가상 게임: 얼티밋 에디션", release_year: 2026, classification: { automatic: "game", basis: "provider_type" },
      preview: { ...emptyPreview, game_type, version_title: "얼티밋 에디션", platforms: ["PC (Microsoft Windows)", "PlayStation 5"] }
    });

    test("묶음 → 종류와 플랫폼, 제목과 겹치는 에디션 숨김", () => {
      expect(getSearchResultSummary(bundle("Bundle"), "game")).toBe("번들 · PC (Microsoft Windows), PlayStation 5 · 2026");
    });

    test("확장팩 → 확장팩", () => {
      expect(getSearchResultSummary(bundle("Expansion"), "game")).toMatch(/^확장팩 ·/);
    });

    test.each(["Main Game", "3", "", null])("본편이나 원본 코드 %o → 종류 숨김", (game_type) => {
      expect(getSearchResultSummary(bundle(game_type), "game")).toBe("PC (Microsoft Windows), PlayStation 5 · 2026");
    });
  });

  test("원제가 제목과 같음 → 숨김, 다름 → 표시", () => {
    const film = (original_title: string) => searchResult({ title: "가상 영화", original_title, release_year: 2019, classification: { automatic: "movie", basis: "provider_type" } });
    expect(getSearchResultSummary(film("가상 영화"), "movie")).toBe("2019");
    expect(getSearchResultSummary(film("Imaginary Film"), "movie")).toBe("Imaginary Film · 2019");
  });

  test("정보 없음 → 빈 요약", () => {
    expect(getSearchResultSummary(volume({ release_year: null, preview: { creators: [] } }), "manga")).toBe("");
  });

  test("긴 저자 이름 → 자르지 않음", () => {
    const long = "아주 긴 저자 이름 ".repeat(15).trim();
    expect(getSearchResultSummary(volume({ release_year: null, preview: { creators: [long] } }), "manga")).toBe(long);
  });
});

describe("부제", () => {
  const preview = { ...emptyPreview, creators: ["저자", "그림"] };

  test("다른 원제 → 원제", () => {
    expect(getMediaByline({ title: "가상 애니", original_title: "架空のアニメ", preview })).toBe("架空のアニメ");
  });

  test("게임 → 플랫폼", () => {
    expect(getMediaByline({ title: "가상 게임", preview: { ...preview, platforms: ["PC", "Switch", "PS5"] } })).toBe("PC, Switch, PS5");
  });

  test("그 밖 → 만든 사람", () => {
    expect(getMediaByline({ title: "책", preview })).toBe("저자, 그림");
  });

  test("제목과 같은 원제만 있음 → 빈 부제", () => {
    expect(getMediaByline({ title: "Imaginary", original_title: "Imaginary" })).toBe("");
  });
});
