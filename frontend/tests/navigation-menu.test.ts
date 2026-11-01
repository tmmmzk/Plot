import { describe, expect, test } from "vitest";

import { searchResult } from "./factories";
import type { Screen } from "../src/app/routing";
import { isNavigationActive } from "../src/components/layout/AppChrome";
import type { MediaCategory } from "../src/types/media";

describe("현재 메뉴 표시", () => {
  const books: Screen = { kind: "category", category: "book" };

  const tv: Screen = { kind: "category", category: "tv" };
  const anime: Screen = { kind: "category", category: "anime" };
  const series: Screen = { kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "series" } };

  test.each<[string, Screen, Screen, MediaCategory | "", boolean]>([
    ["같은 분류", books, { kind: "category", category: "book" }, "", true],
    ["그 분류의 작품 상세", books, { kind: "detail", category: "book", slug: "night-harbor" }, "book", true],
    ["다른 분류의 작품 상세", books, { kind: "detail", category: "movie", slug: "dawn-stop" }, "movie", false],
    ["주소와 분류가 다른 작품 상세", anime, { kind: "detail", category: "tv", slug: "night-city" }, "anime", true],
    ["주소의 종류만 맞는 작품 상세", tv, { kind: "detail", category: "tv", slug: "night-city" }, "anime", false],
    ["TV 시즌", tv, series, "tv", true],
    ["애니로 분류한 시즌", anime, series, "anime", true],
    ["애니로 분류한 시즌의 TV 메뉴", tv, series, "anime", false],
    ["라이브러리에 없는 시즌", anime, { kind: "season", season: "1", target: { kind: "catalog", result: searchResult({ media_type: "tv" }) } }, "anime", true],
    ["라이브러리에 없는 작품", anime, { kind: "catalog", result: searchResult({ media_type: "movie" }) }, "anime", true],
    ["아직 분류를 모르는 작품", tv, series, "", false],
    ["같은 분류로 검색 중", anime, { kind: "search", query: "밤", category: "anime" }, "anime", false],
    ["다른 설정 탭", { kind: "settings", tab: "account" }, { kind: "settings", tab: "notifications" }, "", true],
    ["도구 안의 콜라주", { kind: "tools" }, { kind: "tools", tool: "collage" }, "", true],
    ["다른 화면", { kind: "home" }, { kind: "stats" }, "", false]
  ])("%s → %s", (_, item, screen, category, active) => {
    expect(isNavigationActive(item, screen, category)).toBe(active);
  });
});
