import { describe, expect, test } from "vitest";

import { seasonOverview } from "../src/features/detail/seasonOverview";
import { emptyCatalog, emptyContributors } from "../src/lib/mediaDefinitions";
import type { Catalog } from "../src/types/media";
import type { StructureGroup } from "../src/types/library";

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

describe("시즌 개요", () => {
  test("시즌 정보 → 제목/연도/회차 수/포스터는 시즌 것", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", series, 2, seasonTwo);
    expect(season).toMatchObject({ title: "드라마 시리즈 · 두 번째 시즌", year: 2026, total: 8, posterUrl: "/season-2.jpg" });
  });

  test("시즌 정보 → 줄거리/평점은 시즌 것, 장르는 시리즈 것", () => {
    const { overview } = seasonOverview("드라마 시리즈", "/series.jpg", series, 2, seasonTwo).catalog;
    expect(overview).toEqual({ description: "시즌 줄거리", genres: ["드라마"], rating: { value: 7.5, scale: 10 }, source_material: null });
  });

  test("시즌 정보 → 방영 정보는 시즌 것, 언어/형식/방송 분기는 비움", () => {
    const { screen } = seasonOverview("드라마 시리즈", "/series.jpg", series, 2, seasonTwo).catalog;
    expect(screen).toEqual({
      runtime: seasonTwo.runtime, original_language: null, format: null, broadcast_season: null,
      status: { code: "finished", source_text: "finished" }, episode_count: 8,
      released_at: day("2026-01-01"), ended_at: day("2026-02-19")
    });
  });

  test("시즌 → 시리즈의 제작진/회사 비움", () => {
    const { contributors } = seasonOverview("드라마 시리즈", "/series.jpg", series, 2, seasonTwo).catalog;
    expect(contributors).toEqual(emptyContributors("unavailable"));
  });

  test("시즌 정보 없음 → 시즌 번호 제목, 시리즈 포스터, 나머지 비움", () => {
    const season = seasonOverview("드라마 시리즈", "/series.jpg", series, 2);
    expect(season).toMatchObject({ title: "드라마 시리즈 · 시즌 2", year: null, total: null, posterUrl: "/series.jpg" });
    expect(season.catalog.overview).toMatchObject({ description: null, rating: null });
    expect(season.catalog.screen).toMatchObject({ released_at: null, status: null, runtime: null });
  });
});
