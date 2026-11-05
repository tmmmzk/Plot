import { t, type Translate } from "../src/i18n";

import { describe, expect, test } from "vitest";

import { activityEventText } from "../src/features/tracking/activityText";
import { storedMediaType } from "../src/lib/mediaDefinitions";

const series = { media_type: storedMediaType("anime"), progress_unit: "episode" } as const;
const changed = (t: Translate, kind: string, after: number | string | boolean | null, before: number | string | boolean | null = null, item: Parameters<typeof activityEventText>[2] = { media_type: storedMediaType("movie") }) =>
  activityEventText(t, { kind, change: { before, after } }, item);

describe("활동 문구", () => {
  test.each([
    ["기록 추가", activityEventText(t, { kind: "created", change: null }, series), "기록을 추가했어요"],
    ["에피소드 진행", changed(t, "progress_changed", 5, 4, series), "에피소드 5까지 봤어요"],
    ["노트 지움", changed(t, "notes_changed", false, true, series), "노트를 삭제했어요"],
    ["별점 바꿈", changed(t, "score_changed", 9, 7, series), "별점을 7점에서 9점으로 변경했어요"]
  ])("%s → %s", (_, text, expected) => {
    expect(text).toBe(expected);
  });

  test.each([
    ["total_changed", 10, "전체 진행량을 10으로 변경했어요"],
    ["total_changed", 12, "전체 진행량을 12로 변경했어요"],
    ["repeats_changed", 3, "이전 반복 횟수를 3으로 변경했어요"],
    ["started_on_changed", "2025-03-10", "시작 날짜를 2025-03-10으로 변경했어요"],
    ["finished_on_changed", "2025-03-01", "종료 날짜를 2025-03-01로 변경했어요"]
  ])("조사는 바뀐 값의 소리: %s %s → %s", (kind, after, expected) => {
    expect(changed(t, kind, after)).toBe(expected);
  });

  test.each([
    ["회", { media_type: storedMediaType("movie") }, "진행량을 3회로 변경했어요"],
    ["시간", { media_type: storedMediaType("movie"), progress_unit: "hour" }, "진행량을 3시간으로 변경했어요"]
  ] as const)("진행 단위 %s → 단위에 맞는 조사", (_, item, expected) => {
    expect(changed(t, "progress_changed", 3, null, item)).toBe(expected);
  });
});
