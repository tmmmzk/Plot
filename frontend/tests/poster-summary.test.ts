import { ko } from "../src/i18n/ko";
import { setLanguage, t } from "../src/i18n";
import { describe, expect, test } from "vitest";

import { getNextRelease, getPosterSummaryText, getProgressPercent, getRowPoster, getRowSeasonLabel, getShortProgress, getTrackingNumbers, playthroughArgs, playthroughLabel } from "../src/lib/librarySelectors";
import { storedMediaType } from "../src/lib/mediaDefinitions";
import { libraryRecord, workScope } from "./factories";

// An anime at episode 3 of 12.
const watching = (overrides: Parameters<typeof libraryRecord>[0] = {}) =>
  libraryRecord({ item: { media_type: "anime" }, progress: { value: 3, total: 12, unit: "episode" }, ...overrides });

const series = (overrides: Parameters<typeof libraryRecord>[0] = {}) => watching({ item: { media_type: "tv" }, ...overrides });

describe("포스터 요약", () => {
  test("상태별 묶음 + 진행 없음 → 빈 요약", () => {
    expect(getPosterSummaryText(t, watching({ status: "planned", progress: { value: 0, total: 12, unit: "episode" } }), undefined, { includeStatus: false })).toBe("");
  });

  test("상태별 묶음 → 상태 빼고 회차/진행/점수", () => {
    expect(getPosterSummaryText(t, watching({ status: "paused", score: 8 }), 2, { includeStatus: false })).toBe(`${t("common.librarySelectors.playthrough.watch", { playthrough: 2 })} · ${ko.media.progressUnits.episode} 3 / 12 · ${t("common.librarySelectors.score", { value: 8 })}`);
  });

  test("다시 보는 중, 이번 회차 점수 없음 → 마지막으로 매긴 점수", () => {
    expect(getPosterSummaryText(t, watching({ score: null, last_score: 8 }), 2, { includeStatus: false })).toBe(`${t("common.librarySelectors.playthrough.watch", { playthrough: 2 })} · ${ko.media.progressUnits.episode} 3 / 12 · ${t("common.librarySelectors.score", { value: 8 })}`);
  });

  test("회차 문구 → 보는·읽는·하는 작품마다 고르고, 다시 본 번호는 회차보다 하나 적음", () => {
    // Korean names every kind alike, so the choice shows in English.
    setLanguage("en");
    try {
      for (const [mediaType, kind] of [["tv", "watch"], ["anime", "watch"], ["book", "read"], ["manga", "read"], ["game", "play"]] as const) {
        expect(playthroughLabel(t, storedMediaType(mediaType), 3)).toBe(t(`common.librarySelectors.playthrough.${kind}`, playthroughArgs(3)));
      }
    } finally {
      setLanguage("ko");
    }
    expect(playthroughArgs(3)).toEqual({ playthrough: 3, repeat: 2 });
  });

  test("게임 → 플레이 시간만", () => {
    const game = libraryRecord({ item: { media_type: "game" }, status: "completed", progress: { value: 15.5, total: null, unit: "hour" } });
    expect(getPosterSummaryText(t, game, undefined, { includeStatus: false })).toBe(t("common.format.hours", { value: "15.5" }));
  });

  test("묶지 않은 목록 → 상태 포함", () => {
    expect(getShortProgress(t, watching({ status: "planned", progress: { value: 0, total: 12, unit: "episode" } }))).toBe(ko.media.statuses.planned);
    expect(getShortProgress(t, watching({ status: "paused" }))).toBe(`${ko.media.statuses.paused} · ${ko.media.progressUnits.episode} 3 / 12`);
  });

  test("시즌 카드 → 제목 옆에 시즌을 쓰고 회차는 요약에 둠", () => {
    const season = (season_number: number, playthrough = 1) => series({ scope: workScope({ kind: "season", season_number, playthrough, parent_id: 1 }) });
    expect(getRowSeasonLabel(t, season(1))).toBe(t("media.seasons.number", { number: "1" }));
    expect(getRowSeasonLabel(t, season(2, 3))).toBe(t("media.seasons.number", { number: "2" }));
    expect(getPosterSummaryText(t, season(2, 3), 3)).toBe(`${t("common.librarySelectors.playthrough.watch", { playthrough: 3 })} · ${ko.media.progressUnits.episode} 3 / 12`);
    expect(getRowSeasonLabel(t, season(0))).toBe(ko.media.seasons.special);
    expect(getRowSeasonLabel(t, watching())).toBeNull();
    expect(getRowSeasonLabel(t, series({ scope: workScope({ kind: "season_group", counts_seasons: true }) }))).toBeNull();
    expect(getTrackingNumbers([series()]).get(1)).toBe(1);
  });

  test("시즌 포스터 → 있으면 시즌 것, 없으면 작품 것", () => {
    const item = { media_type: "tv", images: { poster: { url: "/series.jpg" } } } as const;
    const season = (poster_url: string) => libraryRecord({ item, scope: workScope({ kind: "season", season_number: 1, parent_id: 1, season: { title: "시즌 1", poster_url } }) });
    expect(getRowPoster(season("/season.jpg"))).toBe("/season.jpg");
    expect(getRowPoster(season(""))).toBe("/series.jpg");
    expect(getRowPoster(libraryRecord({ item }))).toBe("/series.jpg");
  });

  test("다음 일정 → 이미 지난 일정은 뺌", () => {
    const next_release = { season_number: 2, episode_number: 3, episode_numbers: [3] as number[], precision: "datetime", airs_at: "2099-03-02T14:00:00Z", release_date: null } as const;
    const media = { media_type: "tv", next_release } as const;
    expect(getNextRelease(libraryRecord({ item: media }))).toEqual(next_release);
    expect(getNextRelease(libraryRecord({ item: { ...media, next_release: { ...next_release, airs_at: "2000-01-01T00:00:00Z" } } }))).toBeNull();
  });
});

describe("진행률", () => {
  test("딱 떨어지는 몫 → 서버 규칙처럼 정확한 값", () => {
    expect(getProgressPercent(libraryRecord({ status: "in_progress", progress: { value: 11, total: 20, unit: "episode" } }))).toBe(55);
    expect(getProgressPercent(libraryRecord({ status: "in_progress", progress: { value: 7, total: 25, unit: "page" } }))).toBe(28);
    expect(getProgressPercent(libraryRecord({ status: "in_progress", progress: { value: 1.1, total: 11, unit: "hour" } }))).toBe(10);
  });

  test("전체 없음 → 완료는 100, 나머지는 0", () => {
    expect(getProgressPercent(libraryRecord({ status: "completed", progress: { value: 3, total: null, unit: "item" } }))).toBe(100);
    expect(getProgressPercent(libraryRecord({ status: "in_progress", progress: { value: 3, total: null, unit: "item" } }))).toBe(0);
  });
});
