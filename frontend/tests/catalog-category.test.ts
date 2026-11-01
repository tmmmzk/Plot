import { describe, expect, test } from "vitest";

import { searchResult } from "./factories";
import { catalogCategory, storedMediaType, summaryToSearchResult } from "../src/lib/mediaDefinitions";

describe("카탈로그 작품의 분류", () => {
  test.each([
    ["연 화면의 분류가 있음", { context_category: "manga", classification: { automatic: "book" } }, "manga"],
    ["서버의 분류만 있음", { classification: { automatic: "anime" } }, "anime"],
    ["분류가 없음", {}, "tv"]
  ] as const)("%s → %s", (_, fields, category) => {
    expect(catalogCategory(searchResult({ media_type: "tv", ...fields }))).toBe(category);
  });

  test("연관 작품을 열 때 → 서버의 분류 유지", () => {
    const work = { ...searchResult({ title: "밤의 도시" }), media_type: storedMediaType("tv"), images: { poster: { url: "" } }, classification: { automatic: "anime" } } as const;
    expect(catalogCategory(summaryToSearchResult(work))).toBe("anime");
  });
});
