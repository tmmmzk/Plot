import { t } from "../src/i18n";
import { describe, expect, test } from "vitest";

import { appRedirect, detailTarget, findDetailEntry } from "../src/app/appNavigation";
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
  const model = buildAppLibraryModel(t, [
    row(1, { mediaId: 100 }), row(2, { mediaId: 100, playthrough: 2 }),
    row(10, { kind: "tv", grouping: true }),
    row(11, { kind: "tv", mediaId: 10, season: 1, parent: 10 }),
    row(12, { kind: "tv", mediaId: 10, season: 1, parent: 10, playthrough: 2 }),
    row(13, { kind: "tv", mediaId: 10, season: 2, parent: 10 }),
    row(14, { kind: "tv", mediaId: 10, season: 0, parent: 10 }),
    row(20, { kind: "tv" }),
    row(30, { kind: "tv" }), row(31, { kind: "tv", mediaId: 30, season: 0, parent: 30 })
  ]);

  test("표시 카드 → 작품과 시즌마다 최신 회차 하나", () => {
    expect(ids(model.cards)).toEqual([2, 12, 13, 14, 20, 30, 31]);
  });

  test("정규 시즌 없는 시리즈 → 스페셜 기록이 있어도 시리즈 카드가 남음", () => {
    expect(ids(model.cards)).toEqual(expect.arrayContaining([30, 31]));
  });

  test("작품 목록 → 작품마다 하나", () => {
    expect(ids(model.library)).toEqual([2, 10, 20, 30]);
  });

  test("분류별 수 → 화면의 카드 수", () => {
    expect([model.counts.movie, model.counts.tv]).toEqual([1, 6]);
  });

  test("TV를 애니로 지정 → 애니로 세고, 시즌 주소도 애니", () => {
    const anime = { automatic: "tv", override: "anime", effective: "anime" } as const;
    const season = row(11, { kind: "tv", mediaId: 10, season: 0, parent: 10, classification: anime });
    const asAnime = buildAppLibraryModel(t, [row(10, { kind: "tv", classification: anime }), season]);
    expect([asAnime.counts.anime, asAnime.counts.tv]).toEqual([2, 0]);
    expect(detailTarget(season.id, undefined, asAnime.entriesById)).toEqual({ kind: "season", season: "0", target: { kind: "library", category: "anime", slug: "entry-10" } });
  });
});

describe("상세 이동", () => {
  const series = row(10, { kind: "tv", slug: "series" });
  const season = row(11, { kind: "tv", mediaId: 10, slug: "series", season: 1, parent: 10 });
  const model = buildAppLibraryModel(t, [series, season]);

  test("시즌 기록 → 시리즈 주소에 시즌 선택", () => {
    expect(detailTarget(season.id, undefined, model.entriesById)).toEqual({ kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "series" } });
  });

  test("작품 주소 → 시리즈 기록", () => {
    expect(findDetailEntry({ kind: "detail", category: "tv", slug: "series" }, model)?.id).toBe(series.id);
  });

  test("목록에 시즌 기록만 있는 작품의 주소 → 그 시즌 기록으로 찾음", () => {
    // A TV work another tab added, whose season card a library page opened before the whole list caught up.
    const onlySeason = buildAppLibraryModel(t, [row(21, { kind: "tv", mediaId: 30, slug: "new-series", season: 1, parent: 20 })]);
    const screen = { kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "new-series" } } as const;
    expect(findDetailEntry(screen, onlySeason)?.item.id).toBe(30);
    expect(findDetailEntry({ kind: "detail", category: "tv", slug: "new-series" }, onlySeason)?.item.id).toBe(30);
  });

  test("옛 기록 주소 → 그 기록", () => {
    expect(findDetailEntry({ kind: "detail", entryId: 11 }, model)?.id).toBe(season.id);
  });

  test("연 회차를 지움 → 작품의 남은 회차", () => {
    // The screen names the work, so deleting the playthrough it was opened from leaves the work's other one.
    const rewatch = row(12, { mediaId: 20, slug: "rewatched", playthrough: 2 });
    const first = row(13, { mediaId: 20, slug: "rewatched" });
    const opened = detailTarget(rewatch.id, rewatch, buildAppLibraryModel(t, [rewatch, first]).entriesById);
    expect(findDetailEntry(opened, buildAppLibraryModel(t, [first]))?.id).toBe(first.id);
  });

  test("검색 결과 → 같은 작품의 라이브러리 기록", () => {
    expect(findCatalogEntry(searchResult({ media_type: "tv", source: { provider: "tmdb", id: "10", url: "" } }), model.library)?.id).toBe(series.id);
  });
});

describe("주소 바꾸기", () => {
  const signedIn = { search: "", setupCompleted: true, isStaff: false, libraryLoaded: true, entriesById: new Map<number, LibraryRecord>() };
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
  const admin = { ...signedIn, isStaff: true, detailEntry: movie, entriesById: new Map([[movie.id, movie]]) };

  test("옛 /library 상세 주소 → 작품 주소", () => {
    expect(appRedirect({ ...admin, pathname: "/library/movie/movie-7", screen: detail })).toEqual(detail);
  });

  test("작품 주소 → 그대로", () => {
    expect(appRedirect({ ...admin, pathname: "/movie/movie-7", screen: detail })).toBeNull();
  });

  test("기록 주소로 연 시즌 → 시리즈 주소에 시즌 선택", () => {
    const series = row(10, { kind: "tv", slug: "series" });
    const seasonZero = row(11, { kind: "tv", mediaId: 10, slug: "series", season: 0, parent: 10 });
    expect(appRedirect({
      ...admin, pathname: "/library/entry/11", screen: { kind: "detail", entryId: 11 },
      entriesById: new Map([[series.id, series], [seasonZero.id, seasonZero]]), detailEntry: seasonZero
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
  const book = row(1, { kind: "book", slug: "look-back" });
  const anime = renamed(2, "anime", "look-back", "look-back-2024");
  const series = renamed(3, "tv", "harbor", "harbor-2020");
  const model = buildAppLibraryModel(t, [book, anime, series]);
  const redirectFrom = (screen: Screen) => appRedirect({
    pathname: "/old", search: "", screen, setupCompleted: true, isStaff: false, libraryLoaded: true,
    entriesById: model.entriesById, detailEntry: findDetailEntry(screen, model)
  });

  test.each<[string, Screen, number]>([
    ["주소를 내준 작품", { kind: "detail", category: "anime", slug: "look-back" }, 2],
    ["주소를 유지한 다른 종류의 작품", { kind: "detail", category: "book", slug: "look-back" }, 1],
    ["새 주소", { kind: "detail", category: "anime", slug: "look-back-2024" }, 2],
    ["시즌", { kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "harbor" } }, 3]
  ])("%s → 그 작품", (_, screen, id) => {
    expect(findDetailEntry(screen, model)?.id).toBe(id);
  });

  test("옛 주소로 연 상세 → 새 주소로 이동", () => {
    expect(redirectFrom({ kind: "detail", category: "anime", slug: "look-back" }))
      .toEqual({ kind: "detail", category: "anime", slug: "look-back-2024" });
  });

  test("옛 주소로 연 시즌 → 같은 시즌의 새 주소로 이동", () => {
    expect(redirectFrom({ kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "harbor" } }))
      .toEqual({ kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "harbor-2020" } });
  });

  test("지금 주소 → 이동 없음", () => {
    expect(redirectFrom({ kind: "detail", category: "book", slug: "look-back" })).toBeNull();
  });
});

describe("분류 주소", () => {
  const anime = { automatic: "anime", override: null, effective: "anime" } as const;
  const edgerunners = row(1, { kind: "tv", slug: "edgerunners", classification: anime });
  const harbor = row(2, { kind: "tv", slug: "harbor", classification: { automatic: "tv", override: "anime", effective: "anime" } });
  const dawn = row(3, { kind: "movie", slug: "dawn" });
  const model = buildAppLibraryModel(t, [edgerunners, harbor, dawn]);
  const redirectFrom = (screen: Screen) => appRedirect({
    pathname: "/old", search: "", screen, setupCompleted: true, isStaff: false, libraryLoaded: true,
    entriesById: model.entriesById, detailEntry: findDetailEntry(screen, model)
  });

  test("분류 주소로 찾기", () => {
    expect(findDetailEntry({ kind: "detail", category: "anime", slug: "edgerunners" }, model)?.id).toBe(1);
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

  test("다른 분류로 내준 주소 → 앞부분이 맞는 작품", () => {
    const holder = row(4, { kind: "tv", slug: "look-back", classification: anime });
    const gaveUp = renamed(5, "book", "look-back", "look-back-2020");
    const both = buildAppLibraryModel(t, [holder, gaveUp]);
    expect(findDetailEntry({ kind: "detail", category: "book", slug: "look-back" }, both)?.id).toBe(5);
    expect(findDetailEntry({ kind: "detail", category: "tv", slug: "look-back" }, both)?.id).toBe(4);
    expect(findDetailEntry({ kind: "detail", category: "anime", slug: "look-back" }, both)?.id).toBe(4);
  });

  test("시즌 주소 → TV로 저장한 작품만", () => {
    expect(findDetailEntry({ kind: "season", season: "1", target: { kind: "library", category: "movie", slug: "dawn" } }, model)).toBeUndefined();
  });
});
