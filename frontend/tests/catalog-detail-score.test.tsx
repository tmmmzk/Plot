import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { getCatalogDetail, getCatalogStructure, getRating } from "../src/api/catalog";
import { SeasonScreen } from "../src/features/detail/SeasonScreen";
import { CatalogDetailScreen } from "../src/features/detail/CatalogDetailScreen";
import { defaultPreferences, emptyCatalog } from "../src/lib/mediaDefinitions";
import type { CatalogDetail, SearchResult } from "../src/types/media";
import { catalogDetail, searchResult } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getCatalogDetail: vi.fn(), getCatalogStructure: vi.fn(), getRating: vi.fn()
}));

const anime = searchResult({ media_type: "anime", source: { provider: "anilist", id: "1", url: "" } });
const rated = catalogDetail({
  source: { rating_sources: ["anilist"] },
  catalog: { ...emptyCatalog, overview: { description: null, genres: [], rating: { value: 84, scale: 100 }, source_material: null } }
});

beforeEach(() => {
  vi.mocked(getCatalogStructure).mockResolvedValue({ kind: "episodes", provider: "anilist", selected_group: "", groups: [], items: [], related: [] });
  vi.mocked(getRating).mockReset().mockResolvedValue({
    source: "anilist", score: null, mean: null, scored: null, listed: 12, favourites: null, distribution: [], statuses: null, rankings: [], url: null
  });
});

function renderDetail(detail: CatalogDetail = rated, result: SearchResult = anime, initialSeason?: string) {
  vi.mocked(getCatalogDetail).mockResolvedValue(detail);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {initialSeason === undefined
      ? <CatalogDetailScreen library={[]} result={result} preferences={defaultPreferences}
          onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onOpenSeason={vi.fn()} />
      : <SeasonScreen target={{ kind: "catalog", result }} season={initialSeason} library={[]} preferences={defaultPreferences}
          onSeasonChanged={vi.fn()} onOpenSeries={vi.fn()} onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onRemoved={vi.fn()} />}
  </QueryClientProvider>);
}

test("미추가 작품 → 상단 제공처 평점만 표시하고 작품 정보에 중복 안 함", async () => {
  renderDetail();
  const card = await screen.findByRole("button", { name: new RegExp(t("detail.rating.provider", { source: "AniList" })) });
  const hero = screen.getByRole("heading", { level: 1 }).closest("header")!;
  expect(within(hero).getByRole("button", { name: new RegExp(t("detail.rating.provider", { source: "AniList" })) })).toBe(card);
  expect(card).toHaveTextContent("8.4");
  expect(screen.queryByText(ko.detail.metadata.averageScore)).not.toBeInTheDocument();
  expect(screen.queryByText(ko.detail.rating.personal)).not.toBeInTheDocument();
  expect(getRating).not.toHaveBeenCalled();
  await userEvent.click(card);
  expect(await screen.findByRole("dialog", { name: t("detail.rating.providerDetails", { source: "AniList" }) })).toBeInTheDocument();
  expect(await screen.findByText(ko.detail.rating.listed)).toBeInTheDocument();
  expect(getRating).toHaveBeenCalledOnce();
});

test("미추가 AniList 평균 없음 → 상세 팝오버는 열 수 있음", async () => {
  renderDetail({ ...rated, catalog: emptyCatalog });
  await userEvent.click(await screen.findByRole("button", { name: new RegExp(t("detail.rating.provider", { source: "AniList" })) }));
  expect(await screen.findByText(ko.detail.rating.listed)).toBeInTheDocument();
});

test("평점 상세 미지원 → 상단 평균만 표시", async () => {
  renderDetail({ ...rated, source: { rating_sources: [] } }, searchResult());
  const label = await screen.findByText(t("detail.rating.provider", { source: "TMDB" }));
  expect(label.closest("header")).not.toBeNull();
  expect(label.parentElement).toHaveTextContent("8.4");
  expect(screen.queryByRole("button", { name: new RegExp(t("detail.rating.provider", { source: "TMDB" })) })).not.toBeInTheDocument();
  expect(getRating).not.toHaveBeenCalled();
});

test("TV 시즌 상세 → 시리즈 대신 시즌 평점 표시", async () => {
  vi.mocked(getCatalogStructure).mockResolvedValue({
    kind: "episodes", provider: "tmdb", selected_group: "2", items: [], related: [],
    groups: [{ id: "2", number: 2, title: "두 번째 시즌", description: "", poster_url: "", item_count: 8, rating: { value: 7.1, scale: 10 } }]
  });
  renderDetail({ ...rated, source: { rating_sources: [] } }, searchResult({ media_type: "tv" }), "2");
  const label = await screen.findByText(t("detail.rating.provider", { source: "TMDB" }));
  expect(label.parentElement).toHaveTextContent("7.1");
});

test("평점 없음 + 상세 미지원 → 점수 줄 없음", async () => {
  renderDetail({ ...rated, source: { rating_sources: [] }, catalog: emptyCatalog }, searchResult());
  await screen.findByRole("heading", { level: 1 });
  expect(screen.queryByLabelText(ko.detail.hero.scores)).not.toBeInTheDocument();
});
