import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import {
  authModeFromPath, detailScreenForItem, seasonScreenForItem, publicRouteFromPath, screenFromLocation, screenFromUrl, screenPath, useScreenNavigation, type Screen
} from "../src/app/routing";
import { emptyPreview, progressUnits } from "../src/lib/mediaDefinitions";
import type { MediaCategory, SearchResult } from "../src/types/media";
import { searchResult } from "./factories";

// Opens a path as a fresh tab would: no state left in history.
function visit(path: string) {
  window.history.replaceState(null, "", path);
  return screenFromLocation();
}
const libraryClassification = (category: MediaCategory) => ({ automatic: category, effective: category, override: null });
const at = (path: string, state?: unknown) => screenFromUrl(new URL(path, "http://localhost"), state);
const roundTrip = (screen: Screen) => visit(screenPath(screen));

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("분류 화면의 제목 검색 주소", () => {
  test("검색어 → 새로고침과 뒤로 가기에도 그대로, 없으면 주소에 남기지 않음", () => {
    expect(roundTrip({ kind: "category", category: "anime", query: "가을 정류장" })).toEqual({ kind: "category", category: "anime", query: "가을 정류장" });
    expect(screenPath({ kind: "category", category: "anime" })).toBe("/anime");
  });

  test("앞뒤 공백만 있는 검색어 → 검색 없음, 옛 /library 주소도 검색어 유지", () => {
    expect(at("/anime?query=%20%20")).toEqual({ kind: "category", category: "anime" });
    expect(at("/library/anime?query=%20가을%20")).toEqual({ kind: "category", category: "anime", query: "가을" });
    expect(at(`/anime?query=${"가".repeat(301)}`)).toEqual({ kind: "category", category: "anime", query: "가".repeat(300) });
  });
});

describe("검색 주소", () => {
  test("검색어/종류/페이지 → 새로고침해도 그대로", () => {
    expect(roundTrip({ kind: "search", query: "가상 만화", category: "manga", page: 3 })).toEqual({ kind: "search", query: "가상 만화", category: "manga", page: 3 });
  });

  test.each(["page=0", "page=abc", "page=10001", "page=1&cursor=x"])("잘못된 페이지 %s → 1페이지, 커서 없음", (suffix) => {
    expect(visit(`/search?query=test&${suffix}`)).toEqual({ kind: "search", query: "test", category: "", page: 1 });
  });

  test("새 검색 주소 → 페이지/커서 없음", () => {
    expect(screenPath({ kind: "search", query: "new", category: "manga" })).not.toMatch(/page=|cursor=/);
  });

  test("앞뒤 공백/잘못된 종류/페이지 → 정리", () => {
    expect(at("/search?query=%20test%20&type=invalid&page=abc")).toEqual({ kind: "search", query: "test", category: "", page: 1 });
  });
});

describe("상세 주소", () => {
  test.each<MediaCategory>(["movie", "book", "tv"])("%s 작품 → 직접 들어와도 그 작품", (mediaType) => {
    expect(roundTrip(detailScreenForItem({ classification: libraryClassification(mediaType), slug: "작품-42" }))).toEqual({ kind: "detail", category: mediaType, slug: "작품-42" });
  });

  test.each(["0", "2"])("TV 시즌 %s → 직접 들어와도 그 시즌", (season) => {
    expect(roundTrip(seasonScreenForItem({ classification: libraryClassification("anime"), slug: "작품-42" }, season))).toEqual({ kind: "season", season, target: { kind: "library", category: "anime", slug: "작품-42" } });
  });

  test("분류를 따르는 시즌 주소", () => {
    expect(screenPath(seasonScreenForItem({ classification: libraryClassification("anime"), slug: "edgerunners" }, "1"))).toBe("/anime/edgerunners/season/1");
  });

  test("옛 TV 시즌 주소 → 시즌 화면", () => {
    expect(at("/tv/edgerunners/season/1")).toEqual({ kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "edgerunners" } });
  });

  test("옛 기록 주소 → 기록 번호", () => {
    expect(roundTrip({ kind: "detail", entryId: 42 })).toMatchObject({ kind: "detail", entryId: 42 });
  });
});

describe("카탈로그 주소", () => {
  const work = (media_type: MediaCategory): SearchResult => searchResult({
    media_type, title: "A: 작품 - 원제!", release_year: 2026, total: 12,
    source: { provider: "open-library", id: "/works/OL123W", url: "https://example.com/work" },
    images: { poster: { url: "/poster?size=2" }, backdrop: { url: "" } }
  });

  test.each<MediaCategory>(["movie", "tv", "book"])("%s → 새 탭에서도 작품 요약 그대로", (mediaType) => {
    const screen: Screen = { kind: "catalog", result: work(mediaType) };
    const restored = roundTrip(screen);
    expect(restored).toMatchObject({ kind: "catalog", result: {
      source: screen.result.source, media_type: mediaType, title: screen.result.title, release_year: 2026, total: 12, images: screen.result.images
    } });
    expect(screenPath(restored)).toBe(screenPath(screen));
  });

  test.each(["0", "2"])("카탈로그 시즌 %s → 새 탭에서도 같은 시즌", (season) => {
    const result = work("tv");
    const screen: Screen = { kind: "season", season, target: { kind: "catalog", result } };
    const restored = roundTrip(screen);
    expect(restored).toMatchObject({ kind: "season", season, target: { kind: "catalog", result: { title: result.title, media_type: "tv" } } });
    expect(screenPath(restored)).toBe(screenPath(screen));
  });

  test.each<[string, MediaCategory, MediaCategory]>([["kakao-books", "book", "manga"], ["tmdb", "tv", "anime"]])("%s %s를 %s 탭에서 엶 → 그 카테고리, 분류는 서버가 다시", (provider, native, category) => {
    const screen: Screen = { kind: "catalog", result: searchResult({ media_type: native, source: { provider, id: "123", url: "" }, classification: { automatic: category, basis: "genres" } }) };
    const restored = roundTrip(screen);
    if (restored.kind !== "catalog") throw new Error("카탈로그가 아님");
    expect(restored.result).toMatchObject({ context_category: category, media_type: native, progress_unit: progressUnits[native], source: { id: "123" } });
    expect(restored.result.classification).toBeUndefined();
  });

  test.each(["", "invalid"])("카테고리 %o → 무시", (category) => {
    const restored = visit(`/catalog/book/kakao-books/123?category=${category}`);
    expect(restored.kind === "catalog" && restored.result.context_category).toBeUndefined();
  });
});

describe("화면 주소", () => {
  test.each<[string, Screen]>([
    ["/lists", { kind: "lists" }], ["/lists/42", { kind: "lists", listId: 42 }], ["/timeline", { kind: "timeline" }], ["/setup", { kind: "setup" }],
    ["/discover", { kind: "discover", category: "movie" }], ["/discover/anime", { kind: "discover", category: "anime" }],
    ["/stats/replay", { kind: "replay" }], ["/tools", { kind: "tools" }], ["/tools/collage", { kind: "tools", tool: "collage" }],
    ["/settings/login-screen", { kind: "settings", tab: "login-screen" }]
  ])("%s ↔ 화면", (path, screen) => {
    expect(visit(path)).toEqual(screen);
    expect(screenPath(screen)).toBe(path);
  });

  test("옛 고급 설정 주소 → 데이터 탭", () => {
    expect(at("/settings/advanced")).toEqual({ kind: "settings", tab: "data" });
  });

  test("Replay 연도 → 서버가 셀 수 있는 해까지", () => {
    expect(at("/stats/replay/9998")).toEqual({ kind: "replay", year: 9998 });
    // The server counts a year up to the day after it.
    expect(at("/stats/replay/9999").kind).toBe("not-found");
  });

  test.each([
    "/lists/0", "/lists/-1", "/lists/1e2", "/lists/abc", "/discover/invalid", "/tools/unknown", "/missing", "/movie/example/extra", "/settings/unknown",
    "/tv/example/season", "/library/entry/1e2", "/movie/%E0%A4%A", "/catalog/movie/tmdb/42/%E0%A4%A"
  ])("모르는/잘못된 주소 %s → 찾을 수 없음", (path) => {
    expect(visit(path).kind).toBe("not-found");
  });

  test("/ → 홈", () => {
    expect(visit("/").kind).toBe("home");
  });

  test("로그인 주소에 로그인한 채 → 홈", () => {
    expect(at("/login").kind).toBe("home");
  });

  test.each([["/register", "register"], ["/login", "login"]])("로그인 화면 %s → %s", (path, mode) => {
    expect(authModeFromPath(path)).toBe(mode);
  });

  test("공유 목록 → 토큰을 풀어서, 잘못된 인코딩은 없음", () => {
    expect(publicRouteFromPath("/shared/lists/list%20token/")).toEqual({ kind: "shared-list", token: "list token" });
    expect(publicRouteFromPath("/shared/lists/%E0%A4%A")).toBeNull();
  });
});

describe("기록에 남은 옛 카탈로그 화면", () => {
  const saved: Extract<Screen, { kind: "catalog" }> = { kind: "catalog", result: searchResult({ title: "작품", source: { provider: "tmdb", id: "42", url: "" } }) };

  test("같은 작품 주소 → 남은 화면 그대로", () => {
    expect(at("/movie/%EC%9E%91%ED%92%88", { screen: saved })).toBe(saved);
  });

  test.each([["/movie", "category"], ["/old-catalog-link", "not-found"]])("다른 주소 %s → %s", (path, kind) => {
    expect(at(path, { screen: saved }).kind).toBe(kind);
  });

  test("미리보기 전 형식 → 미리보기는 비우고 옛 사실은 버림", () => {
    // A result saved before card previews carried the provider's facts instead; the screen fetches them.
    const before = { kind: "catalog", result: { ...saved.result, preview: undefined, catalog: { overview: null } } };
    const reopened = at("/movie/%EC%9E%91%ED%92%88", { screen: before });
    expect(reopened.kind === "catalog" && reopened.result.preview).toEqual(emptyPreview);
    expect(reopened.kind === "catalog" && "catalog" in reopened.result).toBe(false);
  });

  // A catalog result an earlier release saved in history, with the provider's flat fields.
  const flat = { kind: "catalog", result: {
    provider_key: "tmdb", provider_id: "42", provider_name: "TMDB", media_type: "movie", title: "작품", year: 2020,
    poster_url: "/poster.jpg", external_url: "https://www.themoviedb.org/movie/42", backdrop_url: "", total: null, catalog: { overview: null }
  } };

  test.each([["/catalog/movie/tmdb/42/작품?title=작품", ""], ["/movie/작품", "https://www.themoviedb.org/movie/42"]])("평평한 옛 형식 + %s → 요약으로", (path, url) => {
    const restored = at(path, { screen: flat });
    expect(restored.kind).toBe("catalog");
    expect(restored.kind === "catalog" && restored.result.source).toEqual({ provider: "tmdb", id: "42", url });
  });

  test("평평한 옛 형식 + 제목뿐인 옛 주소 → 남은 연도/포스터로, 옛 필드는 버림", () => {
    const restored = at("/movie/작품", { screen: flat });
    if (restored.kind !== "catalog") throw new Error("카탈로그가 아님");
    expect([restored.result.release_year, restored.result.images.poster.url, "provider_key" in restored.result, "catalog" in restored.result]).toEqual([2020, "/poster.jpg", false, false]);
  });

  test("옛 카탈로그 시즌 기록 → 제공처를 유지한 시즌 페이지", () => {
    const result = searchResult({ media_type: "tv", title: "작품" });
    const restored = at("/tv/작품/season/0", { screen: { kind: "catalog", result, season: "0" } });
    expect(restored).toEqual({ kind: "season", season: "0", target: { kind: "catalog", result } });
  });

  test("제공처 없는 남은 화면 → 주소대로", () => {
    expect(at("/movie/작품", { screen: { kind: "catalog", result: { title: "작품" } } }).kind).not.toBe("catalog");
  });
});

test("뒤로/앞으로 → 주소에서 화면을 다시 읽음", () => {
  window.scrollTo = () => {};
  const { result } = renderHook(() => useScreenNavigation());
  act(() => result.current.navigate({ kind: "category", category: "movie" }));
  expect(window.location.pathname).toBe("/movie");
  expect(result.current.screen.kind).toBe("category");
  act(() => {
    window.history.replaceState(null, "", "/tv/series");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  // The season list that lived here is gone; its old address opens the TV tab.
  expect(result.current.screen).toEqual({ kind: "category", category: "tv" });
});
