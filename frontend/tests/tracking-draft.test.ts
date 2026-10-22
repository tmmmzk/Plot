import { expect, test } from "vitest";

import { trackingDraftChanged } from "../src/features/tracking/TrackingDialogs";

type Draft = Parameters<typeof trackingDraftChanged>[0];
const draft: Draft = {
  libraryCategory: "anime", automaticCategory: "anime", status: "in_progress", progress: "3", total: "12", score: "7", playthrough: "1",
  startedOn: "2026-09-01", finishedOn: "", startedOnUnknown: false, finishedOnUnknown: false, notes: ""
};

test.each<[string, Draft, Draft, boolean]>([
  ["같은 값", draft, { ...draft }, false],
  ["같은 점수로 저장되는 입력", draft, { ...draft, score: "7.0" }, false],
  ["비운 진행량(0으로 저장)", { ...draft, progress: "0" }, { ...draft, progress: "" }, false],
  ["점수 바꿈", draft, { ...draft, score: "8" }, true],
  ["노트 씀", draft, { ...draft, notes: "다시 보기" }, true],
  ["상태 바꿈", draft, { ...draft, status: "completed" }, true]
])("기록 폼 변경 판단: %s → %s", (_, baseline, edited, changed) => {
  expect(trackingDraftChanged(baseline, edited)).toBe(changed);
});
