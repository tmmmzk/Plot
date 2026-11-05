import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { getCatalogDetail, getCatalogStructure } from "../src/api/catalog";
import { SeasonScreen } from "../src/features/detail/SeasonScreen";
import { CatalogDetailScreen } from "../src/features/detail/CatalogDetailScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { CatalogDetail, SearchResult } from "../src/types/media";
import { catalogDetail, searchResult } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getCatalogDetail: vi.fn(), getCatalogStructure: vi.fn()
}));

const anime = searchResult({ media_type: "anime", source: { provider: "anilist", id: "880", url: "" } });
const airing = catalogDetail({
  next_release: { season_number: null, episode_number: 4, episode_numbers: [4], precision: "datetime", airs_at: "2099-03-02T14:00:00Z", release_date: null }
});

beforeEach(() => {
  vi.mocked(getCatalogStructure).mockResolvedValue({ kind: "episodes", provider: "anilist", selected_group: "", groups: [], items: [], related: [] });
});

function renderDetail(detail: CatalogDetail, result: SearchResult = anime, initialSeason?: string) {
  vi.mocked(getCatalogDetail).mockResolvedValue(detail);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {initialSeason === undefined
      ? <CatalogDetailScreen library={[]} result={result} preferences={defaultPreferences}
          onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onOpenSeason={vi.fn()} />
      : <SeasonScreen target={{ kind: "catalog", result }} season={initialSeason} library={[]} preferences={defaultPreferences}
          onSeasonChanged={vi.fn()} onOpenSeries={vi.fn()} onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onRemoved={vi.fn()} />}
  </QueryClientProvider>);
}

test("미추가 방영 중 작품 → 다음 방영 회차 표시", async () => {
  renderDetail(airing);
  const section = await screen.findByLabelText(ko.detail.nextRelease.heading);
  expect(within(section).getByText(t("detail.structure.episode", { number: "4" }))).toBeInTheDocument();
});

test("다음 회차 없음 → 다음 방영 칸 없음", async () => {
  renderDetail(catalogDetail());
  await screen.findByRole("heading", { level: 1 });
  expect(screen.queryByLabelText(ko.detail.nextRelease.heading)).not.toBeInTheDocument();
});

test("TV 시즌 상세 → 시리즈의 다음 방영은 표시 안 함", async () => {
  vi.mocked(getCatalogStructure).mockResolvedValue({
    kind: "episodes", provider: "tmdb", selected_group: "1", items: [], related: [],
    groups: [{ id: "1", number: 1, title: "첫 번째 시즌", description: "", poster_url: "", item_count: 8 }]
  });
  renderDetail(airing, searchResult({ media_type: "tv" }), "1");
  await screen.findByRole("heading", { level: 1 });
  expect(screen.queryByLabelText(ko.detail.nextRelease.heading)).not.toBeInTheDocument();
});
