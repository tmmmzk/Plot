import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { episodeRowsFor } from "../src/features/detail/DetailSkeleton";
import { LibraryRecordsSection } from "../src/features/detail/LibraryRecordsSection";
import { createCatalogDetailModel, createLibraryDetailModel, workDetailLoading } from "../src/features/detail/detailModels";
import { createCatalogSeasonModel, createLibrarySeasonModel } from "../src/features/detail/seasonModels";
import { seasonData } from "../src/features/detail/seasonOverview";
import { getMediaByline } from "../src/lib/mediaByline";
import { defaultPreferences as preferences, emptyCatalog, emptyPreview } from "../src/lib/mediaDefinitions";
import type { MediaStructure } from "../src/types/library";
import { catalogDetail, mediaItem, searchResult, trackingRecord, workScope } from "./factories";

test.each([
  ["book", { backdrop: false, genres: false, originalTitle: false }],
  ["game", { backdrop: true, genres: true, originalTitle: false }],
  ["movie", { backdrop: true, genres: true, originalTitle: true }]
] as const)("상세 응답 전 자리: %s → 그 종류가 주는 값만", (media_type, expected) => {
  expect(workDetailLoading(searchResult({ media_type }))).toMatchObject(expected);
});

test.each([[7, 7], [null, 10], [0, 10], [40, 24]])("에피소드 스켈레톤 줄 수: %s화 → %s줄", (itemCount, rows) => {
  expect(episodeRowsFor(itemCount)).toBe(rows);
});

describe("카탈로그 상세 모델", () => {
  const known = searchResult({ original_title: "검색 원제" });

  test("상세 원제 → 상세 것", () => {
    const model = createCatalogDetailModel(t, { preferences, result: known, detail: catalogDetail({ original_title: "상세 원제" }) });
    expect(model.enrichedResult.original_title).toBe("상세 원제");
  });

  test("상세 원제 없음 → 검색 결과 원제 유지", () => {
    const model = createCatalogDetailModel(t, { preferences, result: known, detail: catalogDetail({ original_title: null }) });
    expect(model.enrichedResult.original_title).toBe("검색 원제");
  });

  test("미리보기 없는 결과 → 상세 미리보기로 부제", () => {
    // Opened from an address or another work, the result has no preview of its own.
    const result = searchResult({ media_type: "book" });
    expect(getMediaByline(createCatalogDetailModel(t, { preferences, result }).enrichedResult)).toBe("");
    const detail = catalogDetail({ preview: { ...emptyPreview, creators: ["가상 저자"] } });
    expect(getMediaByline(createCatalogDetailModel(t, { preferences, result, detail }).enrichedResult)).toBe("가상 저자");
  });

  // A series found in search, which the details file as anime and describe with their own facts.
  const series = searchResult({
    media_type: "tv", total: 10, classification: { automatic: "tv", basis: "provider_type" },
    images: { poster: { url: "/series.jpg" }, backdrop: { url: "/search-backdrop.jpg" } }
  });
  const detail = catalogDetail({
    classification: { automatic: "anime", basis: "genres" },
    catalog: { ...emptyCatalog, overview: { description: "상세 설명", genres: ["애니메이션"], rating: { value: 8, scale: 10 }, source_material: null } }
  });

  test("상세 → 작품 정보와 분류는 상세 것", () => {
    const model = createCatalogDetailModel(t, { preferences, result: series, detail });
    expect(model.displayCatalog.overview).toMatchObject({ description: "상세 설명", rating: { value: 8, scale: 10 } });
    expect(model.enrichedResult.classification?.automatic).toBe("anime");
  });

  test("상세에 배경 없음 → 검색 결과 배경", () => {
    const model = createCatalogDetailModel(t, { preferences, result: series, detail });
    expect(model.enrichedResult.images.backdrop.url).toBe("/search-backdrop.jpg");
  });

  test("상세 오기 전 → 작품 정보 비움", () => {
    expect(createCatalogDetailModel(t, { preferences, result: series }).displayCatalog).toBe(emptyCatalog);
  });
});

describe("라이브러리 상세 모델", () => {
  const series = mediaItem({ media_type: "tv", title: "드라마 시리즈" });
  const seriesRecord = trackingRecord({ id: 1, progress: { value: 3, total: 10, unit: "episode" } });
  const seasonRecord = trackingRecord({ id: 2, scope: workScope({ kind: "season", season_number: 2, parent_id: 1, playthrough: 2 }) });
  const structure: MediaStructure = {
    kind: "episodes", provider: "tmdb", selected_group: "2", items: [], related: [],
    groups: [{ id: "2", number: 2, title: "두 번째 시즌", description: "", poster_url: "/season-2.jpg", item_count: 8 }]
  };
  const seasonModel = () => createLibrarySeasonModel({
    season: "2", item: series, records: [seriesRecord, seasonRecord],
    seasonData: seasonData(structure, { data: structure, isError: false }, { isError: false }, "2"),
    events: [{ id: 1, kind: "status_changed", occurred_at: "", change: null, record: { id: 2, playthrough: 2, season: null, season_number: 2 } }]
  });

  test("시즌 상세 → 작품 제목 유지, 포스터/분량은 시즌 것", () => {
    const model = seasonModel();
    expect(model.displayItem.title).toBe("드라마 시리즈");
    expect(model.displayItem.images.poster.url).toBe("/season-2.jpg");
    expect(model.facts).toMatchObject({ total: 8 });
  });

  test("시즌 상세 → 기록/활동은 그 시즌 것, 새 시즌 기록은 시리즈 기록 아래", () => {
    const model = seasonModel();
    expect(model.latest?.id).toBe(2);
    expect(model.visibleEvents).toHaveLength(1);
    expect(model.seriesRecord?.id).toBe(1);
  });

  test("시리즈 상세 → 시리즈 기록만", () => {
    const model = createLibraryDetailModel(t, { events: [], item: series, records: [seriesRecord, seasonRecord] });
    expect(model.latest?.id).toBe(1);
    expect(model.facts.total).toBe(10);
    expect(model.visibleRecords.map((record) => record.id)).toEqual([1]);
  });
});

test("카탈로그 시즌 이름이 작품명과 같음 → 상단 제목은 한 번, 작품 정보에 시즌 이름 줄 없음", () => {
  const title = "가상 시리즈";
  const structure: MediaStructure = { kind: "episodes", provider: "tmdb", selected_group: "1", items: [], related: [],
    groups: [{ id: "1", number: 1, title, item_count: 8, poster_url: "", description: "" }] };
  const model = createCatalogSeasonModel(t, {
    detailFailed: false, preferences, result: searchResult({ media_type: "tv", title }),
    seasonData: seasonData(structure, { data: structure, isError: false }, { isError: false }, "1")
  });
  expect(model.displayTitle).toBe(title);
  expect(model.rows.map(([label]) => label)).not.toContain("시즌 이름");
});

test("카탈로그 시즌 포스터 색 → 작품 정보를 기다리는 동안 대기, 실패하면 없음", () => {
  const structure: MediaStructure = { kind: "episodes", provider: "tmdb", selected_group: "1", items: [], related: [],
    groups: [{ id: "1", number: 1, title: "", item_count: 8, poster_url: "/season-1.jpg", description: "", point_color: "" }] };
  const pointColor = (detailFailed: boolean) => createCatalogSeasonModel(t, {
    detailFailed, preferences, result: searchResult({ media_type: "tv" }),
    seasonData: seasonData(structure, { data: structure, isError: false }, { isError: false }, "1")
  }).pointColor;
  expect(pointColor(false)).toBeNull();
  expect(pointColor(true)).toBe("");
});

test("TV 시리즈 기록 카드 → 상태만, 시즌과 회차 없음", () => {
  const parent = trackingRecord({
    status: "in_progress", progress: { value: 2, total: 4, unit: "episode" },
    scope: workScope({ kind: "season_group", counts_seasons: true })
  });
  render(
    <LibraryRecordsSection
      createDisabled={false} isGame={false} item={mediaItem({ media_type: "tv" })} preferences={preferences} records={[parent]}
      onCreate={() => {}} onEdit={() => {}} onOpenActivity={() => {}} onRetry={() => {}}
    />
  );
  const card = screen.getByRole("article");
  expect(card).toHaveTextContent(ko.media.statuses.inProgress);
  expect(card).not.toHaveTextContent("시즌");
  expect(card).not.toHaveTextContent("회차");
});

test("기록 카드가 여럿 → 수정 버튼 이름에 그 기록의 상태와 회차", () => {
  const first = trackingRecord({ id: 1, status: "completed", scope: workScope({ playthrough: 1 }) });
  const second = trackingRecord({ id: 2, status: "in_progress", scope: workScope({ playthrough: 2 }) });
  render(
    <LibraryRecordsSection
      createDisabled={false} isGame={false} item={mediaItem({ media_type: "movie" })} preferences={preferences} records={[second, first]}
      onCreate={() => {}} onEdit={() => {}} onOpenActivity={() => {}} onRetry={() => {}}
    />
  );
  const names = screen.getAllByRole("button", { name: new RegExp(`^${ko.common.librarySelectors.watchRecords} 수정: `) }).map((button) => button.getAttribute("aria-label"));
  expect(new Set(names).size).toBe(2);
  expect(names[0]).toContain(ko.media.statuses.inProgress);
  expect(names[0]).toContain("2회차");
  expect(names[1]).toContain(ko.media.statuses.completed);
});
