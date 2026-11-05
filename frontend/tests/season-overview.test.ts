import { t } from "../src/i18n";
import { describe, expect, test } from "vitest";

import { seasonData, seasonName, seasonOverview, type SeasonData } from "../src/features/detail/seasonOverview";
import { emptyCatalog, emptyContributors, seasonNumberLabel } from "../src/lib/mediaDefinitions";
import type { Catalog } from "../src/types/media";
import type { MediaStructure, StructureGroup } from "../src/types/library";

const day = (value: string) => ({ value, precision: "day", basis: "reported" }) as const;

// A running drama series with one genre, a 50-minute episode and its own synopsis and score.
const series: Catalog = {
  ...emptyCatalog,
  contributors: emptyContributors("available"),
  overview: { description: "시리즈 줄거리", genres: ["드라마"], rating: { value: 9, scale: 10 }, source_material: "원작 소설" },
  screen: {
    runtime: { minutes: 50, scope: "episode", basis: "reported" }, original_language: "ko", format: "TV",
    broadcast_season: { quarter: "SPRING", year: 2020 }, status: { code: "ongoing", source_text: "Returning Series" },
    episode_count: 24, released_at: day("2020-01-01"), ended_at: null
  }
};
const seasonTwo: StructureGroup = {
  id: "2", number: 2, title: "두 번째 시즌", description: "시즌 줄거리", poster_url: "/season-2.jpg", item_count: 8,
  released_at: day("2026-01-01"), ended_at: day("2026-02-19"), rating: { value: 7.5, scale: 10 },
  runtime: { minutes: 47, scope: "episode", basis: "sample" }, status: "finished"
};

// The season as the series' list gives it: no status, end date or runtime, which come from its episodes.
const listedTwo: StructureGroup = { ...seasonTwo, status: null, ended_at: null, runtime: null };
const arrived: SeasonData = { listed: listedTwo, detail: seasonTwo, items: [], settled: true, castSettled: true };
const listedOnly: SeasonData = { listed: listedTwo, settled: false, castSettled: false };
const nothing: SeasonData = { settled: false, castSettled: false };

describe("시즌 개요", () => {
  test("시즌 정보 → 작품 제목을 유지하고 연도/회차 수/포스터는 시즌 것", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, arrived);
    expect(season).toMatchObject({ title: "드라마 시리즈", year: 2026, total: 8, posterUrl: "/season-2.jpg" });
  });

  test("시즌 정보 → 줄거리/평점은 시즌 것, 장르는 시리즈 것", () => {
    const { overview } = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, arrived).catalog;
    expect(overview).toEqual({ description: "시즌 줄거리", genres: ["드라마"], rating: { value: 7.5, scale: 10 }, source_material: null });
  });

  test("시즌 정보 → 방영 정보는 시즌 것, 언어/형식/방송 분기는 비움", () => {
    const { screen } = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, arrived).catalog;
    expect(screen).toEqual({
      runtime: seasonTwo.runtime, original_language: null, format: null, broadcast_season: null,
      status: { code: "finished", source_text: "finished" }, episode_count: 8,
      released_at: day("2026-01-01"), ended_at: day("2026-02-19")
    });
  });

  test("시즌 → 시리즈의 제작진/회사 비움", () => {
    const { contributors } = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, arrived).catalog;
    expect(contributors).toEqual(emptyContributors("unavailable"));
  });

  test("시즌 목록만 도착 → 머리 정보는 목록 것, 에피소드에서 나오는 사실만 로딩", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, listedOnly);
    expect(season).toMatchObject({ year: 2026, total: 8, posterUrl: "/season-2.jpg" });
    expect(season.catalog.overview).toMatchObject({ description: "시즌 줄거리", rating: { value: 7.5, scale: 10 } });
    expect(season.loading).toEqual({ poster: false, score: false, synopsis: false, facts: true, cast: true });
  });

  test("시즌 목록에 줄거리 없음 → 다른 언어 줄거리가 올 수 있으니 시즌 응답까지 로딩", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, { listed: { ...listedTwo, description: "" }, settled: false, castSettled: false });
    expect(season.loading.synopsis).toBe(true);
  });

  test("시즌 정보 없음 → 시리즈 포스터/줄거리로 채우지 않고 전부 로딩", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, nothing);
    expect(season.loading).toEqual({ poster: true, score: true, synopsis: true, facts: true, cast: true });
    expect(season.catalog.overview).toMatchObject({ description: null, rating: null });
  });

  test("시즌 응답 실패 → 목록 정보로 확정하고 로딩 끝", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, { listed: listedTwo, settled: true, castSettled: true });
    expect(season.loading).toEqual({ poster: false, score: false, synopsis: false, facts: false, cast: false });
  });

  test("출연진 → 시즌 것만, 시즌 출연진이 없으면 시리즈 것으로 채우지 않음", () => {
    const seriesCast = { ...series, credits: { ...series.credits, performers: { ...series.credits.performers, total: 273 } } };
    const seasonCast = { ...emptyCatalog.credits, performers: { ...emptyCatalog.credits.performers, total: 48 } };
    expect(seasonOverview("드라마 시리즈", "/series.jpg", "#123456", seriesCast, { ...arrived, credits: seasonCast }).credits.performers.total).toBe(48);
    expect(seasonOverview("드라마 시리즈", "/series.jpg", "#123456", seriesCast, { ...arrived, credits: undefined }).credits.performers.total).toBe(0);
  });

  test("포스터 없는 시즌 → 목록이 도착한 뒤에만 시리즈 포스터", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", "#123456", series, { listed: { ...listedTwo, poster_url: "" }, settled: true, castSettled: true });
    expect(season.posterUrl).toBe("/series.jpg");
  });
});

describe("시즌 포스터 색", () => {
  const posterless: SeasonData = { listed: { ...listedTwo, poster_url: "" }, settled: false, castSettled: false };

  // null is a colour still on its way, so the last one shown stays; "" is one known to be missing.
  test.each<[string, SeasonData, string | null, string | null]>([
    ["시즌 응답 도착", { ...arrived, detail: { ...seasonTwo, point_color: "#445566" } }, "#123456", "#445566"],
    ["시즌 응답 대기", listedOnly, "#123456", null],
    ["목록 대기", nothing, "#123456", null],
    ["시즌 포스터 없음", posterless, "#123456", "#123456"],
    ["시즌 포스터 없음, 시리즈 색 대기", posterless, null, null],
    ["색 계산 실패", { ...arrived, detail: { ...seasonTwo, point_color: "" } }, "#123456", "#123456"],
    ["시즌 응답 실패", { listed: listedTwo, settled: true, castSettled: true }, "#123456", "#123456"],
    ["시즌 색도 시리즈 색도 없음", { ...arrived, detail: { ...seasonTwo, point_color: "" } }, "", ""]
  ])("%s → %s", (_, data, seriesColor, expected) => {
    expect(seasonOverview("드라마 시리즈", "/series.jpg", seriesColor, series, data).pointColor).toBe(expected);
  });
});

describe("시즌 데이터", () => {
  const structure = (selected: string): MediaStructure => ({
    kind: "episodes", provider: "tmdb", selected_group: selected, related: [],
    groups: [listedTwo, { ...listedTwo, id: "3", number: 3 }],
    items: [{ id: `${selected}-1`, number: 1, title: "", description: "", image_url: "", external_url: "", released_at: null, duration_minutes: null, publishers: [] }]
  });

  test("다른 시즌 응답 → 목록은 쓰고 에피소드/상세는 쓰지 않음", () => {
    const data = seasonData(structure("2"), { data: structure("2"), isError: false }, { isError: false }, "3");
    expect(data).toMatchObject({ listed: { id: "3" }, detail: undefined, items: undefined, settled: false });
  });

  test("자기 시즌 응답 → 에피소드와 상세", () => {
    const data = seasonData(structure("3"), { data: structure("3"), isError: false }, { isError: false }, "3");
    expect(data.items?.[0].id).toBe("3-1");
    expect(data).toMatchObject({ detail: { id: "3" }, settled: true });
  });
});

describe("시즌 이름", () => {
  const titles = ["사이버펑크: 엣지러너", "Cyberpunk: Edgerunners"];
  const name = (number: number, title: string, workTitles = titles) => seasonName({ number, title }, workTitles);

  test("TMDB 기본 이름이나 작품명 그대로 → 이름 숨김", () => {
    expect(name(1, t("media.seasons.number", { number: "1" }))).toBeNull();
    expect(name(1, "Season 1")).toBeNull();
    expect(name(1, "사이버펑크: 엣지러너")).toBeNull();
    expect(name(1, " ")).toBeNull();
  });

  test("그 밖의 이름은 공급자가 쓴 그대로", () => {
    expect(name(2, "사이버펑크: 엣지러너 2")).toBe("사이버펑크: 엣지러너 2");
    expect(name(1, "시즌 01 : 이스트 블루 편", ["원피스"])).toBe("시즌 01 : 이스트 블루 편");
    expect(name(3, "2기: 환락의 거리편", ["귀멸의 칼날"])).toBe("2기: 환락의 거리편");
    expect(name(3, t("media.seasons.number", { number: "2" }), ["가상 작품"])).toBe(t("media.seasons.number", { number: "2" }));
  });

  test("시즌 0 → 스페셜로 표시하고 이름은 따로 두지 않음", () => {
    expect(seasonNumberLabel(t, 0)).toBe("스페셜");
    expect(name(0, "극장판 모음")).toBeNull();
  });
});
