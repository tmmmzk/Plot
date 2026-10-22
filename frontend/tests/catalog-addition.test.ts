import { beforeEach, describe, expect, test, vi } from "vitest";

import { apiFetch } from "../src/api/client";
import { addToLibrary, additionSeed } from "../src/api/library";
import { addCatalogMediaToList } from "../src/api/lists";
import { searchResult } from "./factories";

vi.mock("../src/api/client", () => ({ apiFetch: vi.fn() }));

// A long series as search shows it, with everything a card needs.
const seed = {
  source: { provider: "tmdb", id: "1", url: "https://www.themoviedb.org/tv/1" }, media_type: "tv", title: "긴 시리즈", release_year: 2020,
  images: { poster: { url: "/images/proxy/poster" } }
} as const;
const result = searchResult({
  ...seed, total: 1000, classification: { automatic: "anime", basis: "genres" }, context_category: "anime", progress_unit: "episode",
  images: { poster: { url: "/images/proxy/poster" }, backdrop: { url: "/images/proxy/backdrop" } }
});
const sent = () => {
  const [path, options] = vi.mocked(apiFetch).mock.calls[0];
  return { path, body: JSON.parse(String(options?.body)) };
};

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
});

describe("검색 결과 추가", () => {
  test("라이브러리 → 작품은 식별 요약만", async () => {
    await addToLibrary({ item: additionSeed(result), status: "planned", progress: { value: 0, total: 1000 }, library_category_override: null });
    expect(sent()).toEqual({ path: "/api/media/library", body: { item: seed, status: "planned", progress: { value: 0, total: 1000 }, library_category_override: null } });
  });

  test("리스트 → 식별 요약만", async () => {
    await addCatalogMediaToList(1, result);
    expect(sent()).toEqual({ path: "/api/media/lists/1/items", body: seed });
  });
});
