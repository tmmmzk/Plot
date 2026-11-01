import { expect, test, vi } from "vitest";

import { openListItem } from "../src/features/lists/openListItem";
import { emptyPreview, storedMediaType } from "../src/lib/mediaDefinitions";
import type { MediaListItem } from "../src/types/lists";

const item = (preview: MediaListItem["preview"]): MediaListItem => ({
  id: 7, slug: "listed", title: "담은 영화", original_title: null, media_type: storedMediaType("movie"), release_year: null, total: null, progress_unit: "item",
  source: { provider: "tmdb", id: "7", url: "" }, images: { poster: { url: "" }, backdrop: { url: "" } },
  classification: { automatic: "movie", override: null, effective: "movie" }, preview
});

test("미리보기 없음(라이브러리 작품) → 주소로 작품 상세", () => {
  const openers = { onOpenCatalog: vi.fn(), onOpenWork: vi.fn() };
  openListItem(item(null), openers);
  expect(openers.onOpenWork).toHaveBeenCalledWith(expect.objectContaining({ media_type: storedMediaType("movie"), slug: "listed" }));
  expect(openers.onOpenCatalog).not.toHaveBeenCalled();
});

test("미리보기 있음(라이브러리 밖) → 자동 분류로 카탈로그", () => {
  const openers = { onOpenCatalog: vi.fn(), onOpenWork: vi.fn() };
  openListItem(item(emptyPreview), openers);
  expect(openers.onOpenCatalog).toHaveBeenCalledWith(expect.objectContaining({ source: { provider: "tmdb", id: "7", url: "" }, classification: { automatic: "movie" } }));
  expect(openers.onOpenWork).not.toHaveBeenCalled();
});
