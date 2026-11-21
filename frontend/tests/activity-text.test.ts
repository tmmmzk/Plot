import { ko } from "../src/i18n/ko";
import { t, type Translate } from "../src/i18n";

import { describe, expect, test } from "vitest";

import { activityEventText } from "../src/features/tracking/activityText";
import { storedMediaType } from "../src/lib/mediaDefinitions";

const series = { media_type: storedMediaType("anime"), progress_unit: "episode" } as const;
const changed = (t: Translate, kind: string, after: number | string | boolean | null, before: number | string | boolean | null = null, item: Parameters<typeof activityEventText>[2] = { media_type: storedMediaType("movie") }) =>
  activityEventText(t, { kind, change: { before, after } }, item);

describe("활동 문구", () => {
  test.each([
    ["기록 추가", activityEventText(t, { kind: "created", change: null }, series), ko.tracking.event.created],
    ["에피소드 진행", changed(t, "progress_changed", 5, 4, series), t("tracking.event.episodes", { to: 5 })],
    ["노트 지움", changed(t, "notes_changed", false, true, series), ko.tracking.event.notesRemoved],
    ["별점 바꿈", changed(t, "score_changed", 9, 7, series), t("tracking.event.scoreChanged", { from: 7, to: 9 })]
  ])("%s → %s", (_, text, expected) => {
    expect(text).toBe(expected);
  });

  test.each([
    ["total_changed", 10, t("tracking.event.totalChanged", { to: 10 })],
    ["total_changed", 12, t("tracking.event.totalChanged", { to: 12 })],
    ["repeats_changed", 3, t("tracking.event.repeats", { to: 3 })],
    ["started_on_changed", "2025-03-10", t("tracking.event.startedOn", { to: "2025-03-10" })],
    ["finished_on_changed", "2025-03-01", t("tracking.event.finishedOn", { to: "2025-03-01" })]
  ])("조사는 바뀐 값의 소리: %s %s → %s", (kind, after, expected) => {
    expect(changed(t, kind, after)).toBe(expected);
  });

  test.each([
    ["회", { media_type: storedMediaType("movie") }, t("tracking.event.progress", { progress: "3회" })],
    ["시간", { media_type: storedMediaType("movie"), progress_unit: "hour" }, t("tracking.event.progress", { progress: "3시간" })]
  ] as const)("진행 단위 %s → 단위에 맞는 조사", (_, item, expected) => {
    expect(changed(t, "progress_changed", 3, null, item)).toBe(expected);
  });
});
