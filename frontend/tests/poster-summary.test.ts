import { describe, expect, test } from "vitest";

import { canLowerProgress, getPosterSummaryText, getRowProgress, getRowSeasonLabel, getShortProgress, getTrackingNumbers } from "../src/lib/librarySelectors";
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

  test("TV 시리즈 → 대표 시즌을 쓰고 회차는 쓰지 않음", () => {
    const parent = series({ scope: workScope({ kind: "season_summary", summary: { entry_id: 2, season_number: 3, playthrough: 2 } }) });
    const trackingNumber = getTrackingNumbers([parent]).get(parent.id);
    expect(trackingNumber).toBe(1);
    expect(getRowSeasonLabel(parent)).toBe("시즌 3");
    expect(getPosterSummaryText(parent, trackingNumber)).toBe("에피소드 3 / 12");
  });

  test("다시 보는 TV 시리즈 → 시리즈 전체가 아니라 보고 있는 시즌의 진행", () => {
    const parent = series({
      progress: { value: 20, total: 20, unit: "episode" },
      scope: workScope({ kind: "season_summary", summary: { entry_id: 3, season_number: 2, playthrough: 1 } }),
      progress_target: { entry_id: 2, season_number: 1, playthrough: 2, progress: { value: 3, total: 10, unit: "episode" } }
    });
    expect(getRowProgress(parent)).toEqual({ value: 3, total: 10, unit: "episode" });
    expect(getRowSeasonLabel(parent)).toBe("시즌 1");
    expect(getPosterSummaryText(parent)).toBe("에피소드 3 / 10");
  });

  test("빠른 감소 → 열린 시즌이 없는 시리즈에서는 되돌릴 것이 없음", () => {
    const summary = workScope({ kind: "season_summary", summary: { entry_id: 2, season_number: 1, playthrough: 1 } });
    const target = { entry_id: 2, season_number: 1, playthrough: 1 };
    expect(canLowerProgress(series({ scope: summary }))).toBe(false);
    expect(canLowerProgress(series({ scope: summary, progress_target: { ...target, progress: { value: 1, total: 10, unit: "episode" } } }))).toBe(true);
    expect(canLowerProgress(series({ scope: summary, progress_target: { ...target, progress: { value: 0, total: 10, unit: "episode" } } }))).toBe(false);
    expect(getRowSeasonLabel(watching())).toBeNull();
    // Without seasons a series moves its own progress, as any other work does.
    expect(canLowerProgress(series())).toBe(true);
    expect(canLowerProgress(watching())).toBe(true);
  });
});
