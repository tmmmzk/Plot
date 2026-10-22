import { describe, expect, test } from "vitest";

import type { Screen } from "../src/app/routing";
import { isNavigationActive, primaryNavigation, utilityNavigation } from "../src/components/layout/AppChrome";

test("데스크톱/모바일 메뉴 → 같은 항목, 같은 순서", () => {
  expect(primaryNavigation.map((item) => item.label)).toEqual(["홈", "둘러보기"]);
  expect(utilityNavigation.map((item) => [item.label, item.target.kind])).toEqual([
    ["리스트", "lists"], ["캘린더", "calendar"], ["타임라인", "timeline"], ["통계", "stats"], ["설정", "settings"]
  ]);
});

describe("현재 메뉴 표시", () => {
  const books: Screen = { kind: "category", mediaType: "book" };

  test.each<[string, Screen, Screen, boolean]>([
    ["같은 분류", books, { kind: "category", mediaType: "book" }, true],
    ["그 분류의 작품 상세", books, { kind: "detail", mediaType: "book", slug: "night-harbor" }, true],
    ["다른 분류의 작품 상세", books, { kind: "detail", mediaType: "movie", slug: "dawn-stop" }, false],
    ["TV 시리즈", { kind: "tv-series" }, { kind: "tv-series" }, true],
    ["다른 설정 탭", { kind: "settings", tab: "account" }, { kind: "settings", tab: "notifications" }, true],
    ["다른 화면", { kind: "home" }, { kind: "stats" }, false]
  ])("%s → %s", (_, item, screen, active) => {
    expect(isNavigationActive(item, screen)).toBe(active);
  });
});
