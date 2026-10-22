import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { getCatalogDetail, getCatalogStructure, getProviderRating } from "../src/api/catalog";
import { CatalogDetailScreen } from "../src/features/detail/CatalogDetailScreen";
import { defaultPreferences, emptyCatalog } from "../src/lib/mediaDefinitions";
import type { CatalogDetail, SearchResult } from "../src/types/media";
import { catalogDetail, searchResult } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getCatalogDetail: vi.fn(), getCatalogStructure: vi.fn(), getProviderRating: vi.fn()
}));

const anime = searchResult({ media_type: "anime", source: { provider: "anilist", id: "1", url: "" } });
const rated = catalogDetail({
  source: { supports_rating: true },
  catalog: { ...emptyCatalog, overview: { description: null, genres: [], rating: { value: 84, scale: 100 }, source_material: null } }
});

beforeEach(() => {
  vi.mocked(getCatalogStructure).mockResolvedValue({ kind: "episodes", provider: "anilist", selected_group: "", groups: [], items: [], related: [] });
  vi.mocked(getProviderRating).mockReset().mockResolvedValue({
    provider: "anilist", score: null, mean_score: null, distribution: [], rankings: [], popularity: 12, favourites: null, url: null
  });
});

function renderDetail(detail: CatalogDetail = rated, result: SearchResult = anime, initialSeason?: string) {
  vi.mocked(getCatalogDetail).mockResolvedValue(detail);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CatalogDetailScreen library={[]} result={result} preferences={defaultPreferences} initialSeason={initialSeason}
      onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onSeasonChanged={vi.fn()} />
  </QueryClientProvider>);
}

test("미추가 작품 → 상단 제공처 평점만 표시하고 작품 정보에 중복 안 함", async () => {
  renderDetail();
  const card = await screen.findByRole("button", { name: /AniList 평점/ });
  const hero = screen.getByRole("heading", { level: 1 }).closest("header")!;
  expect(within(hero).getByRole("button", { name: /AniList 평점/ })).toBe(card);
  expect(card).toHaveTextContent("8.4");
  expect(screen.queryByText("평균 점수")).not.toBeInTheDocument();
  expect(screen.queryByText("내 평점")).not.toBeInTheDocument();
  expect(getProviderRating).not.toHaveBeenCalled();
  await userEvent.click(card);
  expect(await screen.findByRole("dialog", { name: "AniList 평점 상세" })).toBeInTheDocument();
  expect(await screen.findByText("목록에 담은 사람")).toBeInTheDocument();
  expect(getProviderRating).toHaveBeenCalledOnce();
});

test("미추가 AniList 평균 없음 → 상세 팝오버는 열 수 있음", async () => {
  renderDetail({ ...rated, catalog: emptyCatalog });
  await userEvent.click(await screen.findByRole("button", { name: /AniList 평점/ }));
  expect(await screen.findByText("목록에 담은 사람")).toBeInTheDocument();
});

test("평점 상세 미지원 → 상단 평균만 표시", async () => {
  renderDetail({ ...rated, source: { supports_rating: false } }, searchResult());
  const label = await screen.findByText("TMDB 평점");
  expect(label.closest("header")).not.toBeNull();
  expect(label.parentElement).toHaveTextContent("8.4");
  expect(screen.queryByRole("button", { name: /TMDB 평점/ })).not.toBeInTheDocument();
  expect(getProviderRating).not.toHaveBeenCalled();
});

test("TV 시즌 상세 → 시리즈 대신 시즌 평점 표시", async () => {
  vi.mocked(getCatalogStructure).mockResolvedValue({
    kind: "episodes", provider: "tmdb", selected_group: "2", items: [], related: [],
    groups: [{ id: "2", number: 2, title: "두 번째 시즌", description: "", poster_url: "", item_count: 8, rating: { value: 7.1, scale: 10 } }]
  });
  renderDetail({ ...rated, source: { supports_rating: false } }, searchResult({ media_type: "tv" }), "2");
  const label = await screen.findByText("TMDB 평점");
  expect(label.parentElement).toHaveTextContent("7.1");
});

test("평점 없음 + 상세 미지원 → 점수 줄 없음", async () => {
  renderDetail({ ...rated, source: { supports_rating: false }, catalog: emptyCatalog }, searchResult());
  await screen.findByRole("heading", { level: 1 });
  expect(screen.queryByLabelText("점수 및 기록")).not.toBeInTheDocument();
});
