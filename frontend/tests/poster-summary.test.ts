import { describe, expect, test } from "vitest";

import { getPosterSummaryText, getShortProgress, getTrackingNumbers } from "../src/lib/librarySelectors";
import { libraryRecord, workScope } from "./factories";

// An anime at episode 3 of 12.
const watching = (overrides: Parameters<typeof libraryRecord>[0] = {}) =>
  libraryRecord({ item: { media_type: "anime" }, progress: { value: 3, total: 12, unit: "episode" }, ...overrides });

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

  test("TV 부모 → 대표 시즌과 그 시즌의 회차", () => {
    const parent = watching({
      id: 1, item: { media_type: "tv" },
      scope: workScope({ kind: "season_summary", playthrough: 3, summary: { entry_id: 2, season_number: 0, playthrough: 2 } })
    });
    const trackingNumber = getTrackingNumbers([parent]).get(parent.id);
    expect(trackingNumber).toBe(2);
    expect(getPosterSummaryText(parent, trackingNumber)).toBe("시즌 0 · 2회차 · 에피소드 3 / 12");
  });
});
