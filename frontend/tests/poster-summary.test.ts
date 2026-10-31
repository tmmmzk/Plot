import { describe, expect, test } from "vitest";

import { compareWorkSeasons, getNextRelease, getPosterSummaryText, getRowPoster, getRowSeasonLabel, getShortProgress, getTrackingNumbers } from "../src/lib/librarySelectors";
import { libraryRecord, workScope } from "./factories";

// An anime at episode 3 of 12.
const watching = (overrides: Parameters<typeof libraryRecord>[0] = {}) =>
  libraryRecord({ item: { media_type: "anime" }, progress: { value: 3, total: 12, unit: "episode" }, ...overrides });

const series = (overrides: Parameters<typeof libraryRecord>[0] = {}) => watching({ item: { media_type: "tv" }, ...overrides });

describe("포스터 요약", () => {
  test("상태별 묶음 + 진행 없음 → 빈 요약", () => {
    expect(getPosterSummaryText(watching({ status: "planned", progress: { value: 0, total: 12, unit: "episode" } }), undefined, { includeStatus: false })).toBe("");
  });

  test("상태별 묶음 → 상태 빼고 회차/진행/점수", () => {
    expect(getPosterSummaryText(watching({ status: "paused", score: 8 }), 2, { includeStatus: false })).toBe("2회차 · 에피소드 3 / 12 · 8점");
  });

  test("다시 보는 중, 이번 회차 점수 없음 → 마지막으로 매긴 점수", () => {
    expect(getPosterSummaryText(watching({ score: null, last_score: 8 }), 2, { includeStatus: false })).toBe("2회차 · 에피소드 3 / 12 · 8점");
  });

  test("게임 → 플레이 시간만", () => {
    const game = libraryRecord({ item: { media_type: "game" }, status: "completed", progress: { value: 15.5, total: null, unit: "hour" } });
    expect(getPosterSummaryText(game, undefined, { includeStatus: false })).toBe("15.5시간");
  });

  test("묶지 않은 목록 → 상태 포함", () => {
    expect(getShortProgress(watching({ status: "planned", progress: { value: 0, total: 12, unit: "episode" } }))).toBe("계획됨");
    expect(getShortProgress(watching({ status: "paused" }))).toBe("중단 · 에피소드 3 / 12");
  });

  test("시즌 카드 → 제목 옆에 시즌을 쓰고 회차는 요약에 둠", () => {
    const season = (season_number: number, playthrough = 1) => series({ scope: workScope({ kind: "season", season_number, playthrough, parent_id: 1 }) });
    expect(getRowSeasonLabel(season(1))).toBe("시즌 1");
    expect(getRowSeasonLabel(season(2, 3))).toBe("시즌 2");
    expect(getPosterSummaryText(season(2, 3), 3)).toBe("3회차 · 에피소드 3 / 12");
    expect(getRowSeasonLabel(season(0))).toBe("스페셜");
    expect(getRowSeasonLabel(watching())).toBeNull();
    expect(getRowSeasonLabel(series({ scope: workScope({ kind: "season_summary", summary: { entry_id: 2, season_number: 3, playthrough: 2 } }) }))).toBeNull();
    expect(getTrackingNumbers([series()]).get(1)).toBe(1);
  });

  test("제목이 같은 작품 → 시즌이 섞이지 않고 작품마다 모임", () => {
    const card = (id: number, work: number, season_number: number, playthrough = 1) =>
      libraryRecord({ id, item: { id: work, media_type: "tv" }, scope: workScope({ kind: "season", season_number, playthrough, parent_id: work }) });
    const cards = [card(1, 20, 2), card(2, 10, 2), card(3, 20, 1), card(4, 10, 1, 2), card(5, 10, 1)];
    expect([...cards].sort(compareWorkSeasons).map((row) => row.id)).toEqual([5, 4, 2, 3, 1]);
  });

  test("시즌 포스터 → 있으면 시즌 것, 없으면 작품 것", () => {
    const item = { media_type: "tv", images: { poster: { url: "/series.jpg" } } } as const;
    const season = (poster_url: string) => libraryRecord({ item, scope: workScope({ kind: "season", season_number: 1, parent_id: 1, season: { title: "시즌 1", poster_url } }) });
    expect(getRowPoster(season("/season.jpg"))).toBe("/season.jpg");
    expect(getRowPoster(season(""))).toBe("/series.jpg");
    expect(getRowPoster(libraryRecord({ item }))).toBe("/series.jpg");
  });

  test("다음 일정 → 기다리는 기록에만", () => {
    const next_release = { season_number: 2, episode_number: 3, precision: "datetime", airs_at: "2099-03-02T14:00:00Z", release_date: null } as const;
    const media = { media_type: "tv", next_release } as const;
    expect(getNextRelease(libraryRecord({ status: "in_progress", item: media }))).toEqual(next_release);
    expect(getNextRelease(libraryRecord({ status: "planned", item: media }))).toEqual(next_release);
    expect(getNextRelease(libraryRecord({ status: "paused", item: media }))).toBeNull();
    expect(getNextRelease(libraryRecord({ status: "in_progress", item: { ...media, next_release: { ...next_release, airs_at: "2000-01-01T00:00:00Z" } } }))).toBeNull();
  });
});
