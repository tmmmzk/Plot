import { describe, expect, test } from "vitest";

import { appRedirect, detailTarget } from "../src/app/appNavigation";
import { buildAppLibraryModel } from "../src/app/libraryModel";
import type { Screen } from "../src/app/routing";
import { findCatalogEntry } from "../src/lib/librarySelectors";
import type { LibraryItem, LibraryRecord } from "../src/types/library";
import type { MediaCategory } from "../src/types/media";
import { libraryRecord, searchResult, workScope } from "./factories";

// A library row: a record of work `mediaId` (its own ID by default), optionally a season under `parent`, or a series
// with regular seasons (`grouping`).
function row(id: number, { mediaId = id, kind = "movie", slug = `entry-${mediaId}`, playthrough = 1, season, parent, classification, grouping = false }: {
  mediaId?: number; kind?: MediaCategory; slug?: string; playthrough?: number; season?: number; parent?: number; classification?: LibraryItem["classification"]; grouping?: boolean;
} = {}): LibraryRecord {
  return libraryRecord({
    id, status: "planned",
    scope: workScope({ kind: grouping ? "season_group" : season === undefined ? "work" : "season", playthrough, season_number: season ?? null, parent_id: parent ?? null }),
    item: { id: mediaId, slug, media_type: kind, source: { provider: "tmdb", id: String(mediaId), url: "" }, ...(classification ? { classification } : {}) }
  });
}
const ids = (rows: LibraryRecord[]) => rows.map((item) => item.id);
/** A work that gave up `old` as its address to a work of another type. */
function renamed(id: number, kind: MediaCategory, old: string, slug: string) {
  const record = row(id, { kind, slug });
  return { ...record, item: { ...record.item, previous_slugs: [old] } };
}

describe("앱 라이브러리 모델", () => {
  const model = buildAppLibraryModel([
    row(1, { mediaId: 100 }), row(2, { mediaId: 100, playthrough: 2 }),
    row(10, { kind: "tv", grouping: true }),
    row(11, { kind: "tv", mediaId: 10, season: 1, parent: 10 }),
    row(12, { kind: "tv", mediaId: 10, season: 1, parent: 10, playthrough: 2 }),
    row(13, { kind: "tv", mediaId: 10, season: 2, parent: 10 }),
    row(14, { kind: "tv", mediaId: 10, season: 0, parent: 10 }),
    row(20, { kind: "tv" }),
    row(30, { kind: "tv" }), row(31, { kind: "tv", mediaId: 30, season: 0, parent: 30 })
  ]);

  test("작품 목록 → 작품마다 하나", () => {
    expect(ids(model.library)).toEqual([2, 10, 20, 30]);
  });

  test("TV를 애니로 지정 → 시즌 주소도 애니", () => {
    const anime = { automatic: "tv", override: "anime", effective: "anime" } as const;
    const season = row(11, { kind: "tv", mediaId: 10, season: 0, parent: 10, classification: anime });
    expect(detailTarget(season.id, season)).toEqual({ kind: "season", season: "0", target: { kind: "library", category: "anime", slug: "entry-10" } });
  });
});

describe("상세 이동", () => {
  const series = row(10, { kind: "tv", slug: "series" });
  const season = row(11, { kind: "tv", mediaId: 10, slug: "series", season: 1, parent: 10 });
  const model = buildAppLibraryModel([series, season]);

  test("시즌 기록 → 시리즈 주소에 시즌 선택", () => {
    expect(detailTarget(season.id, season)).toEqual({ kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "series" } });
  });

  test("기록 없이 ID만 → 서버가 답하는 옛 기록 주소", () => {
    expect(detailTarget(11)).toEqual({ kind: "detail", entryId: 11 });
  });

  test("검색 결과 → 같은 작품의 라이브러리 기록", () => {
    expect(findCatalogEntry(searchResult({ media_type: "tv", source: { provider: "tmdb", id: "10", url: "" } }), model.library)?.id).toBe(series.id);
  });
});

describe("주소 바꾸기", () => {
  const signedIn = { search: "", setupCompleted: true, isStaff: false };
  const providers: Screen = { kind: "settings", tab: "providers" };

  test.each<[string, Parameters<typeof appRedirect>[0], Screen]>([
    ["처음 설정 전", { ...signedIn, pathname: "/login", screen: providers, setupCompleted: false }, { kind: "setup" }],
    ["로그인한 채 로그인 주소", { ...signedIn, pathname: "/login", screen: { kind: "home" } }, { kind: "home" }],
    ["관리자 아닌데 제공자 설정", { ...signedIn, pathname: "/settings/providers", screen: providers }, { kind: "settings", tab: "account" }],
    ["관리자 아닌데 로그인 화면 설정", { ...signedIn, pathname: "/settings/login-screen", screen: { kind: "settings", tab: "login-screen" } }, { kind: "settings", tab: "account" }],
    ["옛 고급 설정 주소", { ...signedIn, pathname: "/settings/advanced", screen: { kind: "settings", tab: "data" } }, { kind: "settings", tab: "data" }]
  ])("%s → %o", (_, context, target) => {
    expect(appRedirect(context)).toEqual(target);
  });

  const movie = row(7, { slug: "movie-7" });
  const detail: Screen = { kind: "detail", category: "movie", slug: "movie-7" };
  const admin = { ...signedIn, isStaff: true, detailEntry: movie };

  test("옛 /library 상세 주소 → 작품 주소", () => {
    expect(appRedirect({ ...admin, pathname: "/library/movie/movie-7", screen: detail })).toEqual(detail);
  });

  test("작품 주소 → 그대로", () => {
    expect(appRedirect({ ...admin, pathname: "/movie/movie-7", screen: detail })).toBeNull();
  });

  test("기록 주소로 연 시즌 → 시리즈 주소에 시즌 선택", () => {
    const seasonZero = row(11, { kind: "tv", mediaId: 10, slug: "series", season: 0, parent: 10 });
    expect(appRedirect({
      ...admin, pathname: "/library/entry/11", screen: { kind: "detail", entryId: 11 }, detailEntry: seasonZero
    })).toEqual({ kind: "season", season: "0", target: { kind: "library", category: "tv", slug: "series" } });
  });

  describe("카탈로그 주소", () => {
    const catalog: Screen = { kind: "season", season: "2", target: { kind: "catalog", result: searchResult({ media_type: "tv", title: "Series", release_year: 2026, total: 12, source: { provider: "tmdb", id: "7", url: "" } }) } };

    test("라이브러리에 있는 작품 → 작품 주소에 시즌 선택", () => {
      const tv = row(8, { kind: "tv", slug: "series", mediaId: 7 });
      expect(appRedirect({ ...admin, pathname: "/catalog/tv/tmdb/7/series", screen: catalog, catalogEntry: tv })).toEqual({ kind: "season", season: "2", target: { kind: "library", category: "tv", slug: "series" } });
    });

    test("전체 주소 → 그대로", () => {
      expect(appRedirect({ ...admin, pathname: "/catalog/tv/tmdb/7/series", search: "?title=Series&year=2026&total=12&season=2", screen: catalog })).toBeNull();
    });

    test("짧은 주소 → 전체 주소로", () => {
      expect(appRedirect({ ...admin, pathname: "/catalog/tv/tmdb/7", screen: catalog })).toBe(catalog);
    });
  });
});

describe("작품의 옛 주소", () => {
  // The record the server answers each address with; which work an address names is the server's rule.
  const book = row(1, { kind: "book", slug: "look-back" });
  const anime = renamed(2, "anime", "look-back", "look-back-2024");
  const series = renamed(3, "tv", "harbor", "harbor-2020");
  const redirectFrom = (screen: Screen, detailEntry: LibraryRecord) => appRedirect({
    pathname: "/old", search: "", screen, setupCompleted: true, isStaff: false, detailEntry
  });

  test("옛 주소로 연 상세 → 새 주소로 이동", () => {
    expect(redirectFrom({ kind: "detail", category: "anime", slug: "look-back" }, anime))
      .toEqual({ kind: "detail", category: "anime", slug: "look-back-2024" });
  });

  test("옛 주소로 연 시즌 → 같은 시즌의 새 주소로 이동", () => {
    expect(redirectFrom({ kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "harbor" } }, series))
      .toEqual({ kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "harbor-2020" } });
  });

  test("지금 주소 → 이동 없음", () => {
    expect(redirectFrom({ kind: "detail", category: "book", slug: "look-back" }, book)).toBeNull();
  });
});

describe("분류 주소", () => {
  const anime = { automatic: "anime", override: null, effective: "anime" } as const;
  const edgerunners = row(1, { kind: "tv", slug: "edgerunners", classification: anime });
  const harbor = row(2, { kind: "tv", slug: "harbor", classification: { automatic: "tv", override: "anime", effective: "anime" } });
  const dawn = row(3, { kind: "movie", slug: "dawn" });
  const bySlug = new Map([edgerunners, harbor, dawn].map((entry) => [entry.item.slug, entry]));
  // The server answers an address by the work's slug here; the screen moves to the work's category.
  const redirectFrom = (screen: Screen) => appRedirect({
    pathname: "/old", search: "", screen, setupCompleted: true, isStaff: false,
    detailEntry: bySlug.get(screen.kind === "season" && screen.target.kind === "library" ? screen.target.slug : screen.kind === "detail" ? screen.slug ?? "" : "")
  });

  test("분류 주소 → 이동 없음", () => {
    expect(redirectFrom({ kind: "detail", category: "anime", slug: "edgerunners" })).toBeNull();
  });

  test.each<[string, Screen, Screen]>([
    ["저장 종류로 된 옛 상세 주소", { kind: "detail", category: "tv", slug: "edgerunners" }, { kind: "detail", category: "anime", slug: "edgerunners" }],
    ["저장 종류로 된 옛 시즌 주소", { kind: "season", season: "2", target: { kind: "library", category: "tv", slug: "edgerunners" } }, { kind: "season", season: "2", target: { kind: "library", category: "anime", slug: "edgerunners" } }],
    ["사용자가 분류를 바꾼 작품", { kind: "detail", category: "tv", slug: "harbor" }, { kind: "detail", category: "anime", slug: "harbor" }],
    ["틀린 분류", { kind: "detail", category: "book", slug: "dawn" }, { kind: "detail", category: "movie", slug: "dawn" }]
  ])("%s → 분류 주소로 이동", (_, screen, target) => {
    expect(redirectFrom(screen)).toEqual(target);
  });
});
