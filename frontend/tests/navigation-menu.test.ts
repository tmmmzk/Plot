import { describe, expect, test } from "vitest";

import { searchResult } from "./factories";
import type { Screen } from "../src/app/routing";
import { isNavigationActive } from "../src/components/layout/AppChrome";

describe("현재 메뉴 표시", () => {
  const books: Screen = { kind: "category", mediaType: "book" };

  test.each<[string, Screen, Screen, boolean]>([
    ["같은 분류", books, { kind: "category", mediaType: "book" }, true],
    ["그 분류의 작품 상세", books, { kind: "detail", mediaType: "book", slug: "night-harbor" }, true],
    ["다른 분류의 작품 상세", books, { kind: "detail", mediaType: "movie", slug: "dawn-stop" }, false],
    ["다른 설정 탭", { kind: "settings", tab: "account" }, { kind: "settings", tab: "notifications" }, true],
    ["도구 안의 콜라주", { kind: "tools" }, { kind: "tools", tool: "collage" }, true],
    ["TV 시즌", { kind: "category", mediaType: "tv" }, { kind: "season", season: "0", target: { kind: "library", slug: "series" } }, true],
    ["미추가 시즌", { kind: "category", mediaType: "tv" }, { kind: "season", season: "1", target: { kind: "catalog", result: searchResult({ media_type: "tv" }) } }, false],
    ["다른 화면", { kind: "home" }, { kind: "stats" }, false]
  ])("%s → %s", (_, item, screen, active) => {
    expect(isNavigationActive(item, screen)).toBe(active);
  });
});
