import { expect, test } from "vitest";

import { isNextReleaseAhead, untilNextReleaseEnds } from "../src/lib/nextRelease";
import type { NextRelease } from "../src/types/releaseSchedules";

const HOUR = 60 * 60 * 1000;
const now = new Date(2027, 0, 3, 22, 0).getTime();
const timed: NextRelease = {
  season_number: null, episode_number: 4, episode_numbers: [4], precision: "datetime", airs_at: new Date(now + HOUR).toISOString(), release_date: null
};
const dateOnly: NextRelease = {
  season_number: 2, episode_number: 5, episode_numbers: [5], precision: "date", airs_at: "2027-01-03T00:00:00Z", release_date: "2027-01-03"
};

test("시각 있는 회차 → 방영 시각까지만 다음 회차", () => {
  expect(isNextReleaseAhead(timed, now)).toBe(true);
  expect(isNextReleaseAhead(timed, now + HOUR)).toBe(false);
});

test("날짜만 있는 회차 → 그날이 끝날 때까지 다음 회차", () => {
  expect(isNextReleaseAhead(dateOnly, now)).toBe(true);
  expect(isNextReleaseAhead(dateOnly, new Date(2027, 0, 4).getTime())).toBe(false);
});

test("캐시 시간 → 다음 회차가 끝나는 때까지로 줄임", () => {
  expect(untilNextReleaseEnds(6 * HOUR, timed, now)).toBe(HOUR);
  expect(untilNextReleaseEnds(6 * HOUR, { ...timed, airs_at: new Date(now - HOUR).toISOString() }, now)).toBe(0);
  expect(untilNextReleaseEnds(6 * HOUR, null, now)).toBe(6 * HOUR);
});
