import { expect, test } from "vitest";

import { weeksCovering } from "../src/features/timeline/ActivityHeatmap";

test.each([
  ["2026", "sunday", 53],
  // 2028 starts on a Saturday and is a leap year: January 1 has a week of its own, December 31 another.
  ["2028", "sunday", 54],
  ["2028", "monday", 53]
] as const)("한 해 히트맵: %s년, %s 시작 → %i주", (year, weekStart, weeks) => {
  expect(weeksCovering(`${year}-01-01`, `${year}-12-31`, weekStart)).toBe(weeks);
});
