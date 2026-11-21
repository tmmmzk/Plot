import { setLanguage, t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { getCatalogDetail, getCatalogStructure } from "../src/api/catalog";
import { CatalogDetailScreen } from "../src/features/detail/CatalogDetailScreen";
import { emptyCatalog, defaultPreferences } from "../src/lib/mediaDefinitions";
import type { CatalogDetail, SearchResult } from "../src/types/media";
import { catalogDetail, searchResult } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getCatalogDetail: vi.fn(), getCatalogStructure: vi.fn()
}));

const film = searchResult({ title: "멀리 간 항해", images: { poster: { url: "/voyage.jpg" }, backdrop: { url: "" } } });

function renderDetail(result: SearchResult) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CatalogDetailScreen library={[]} result={result} preferences={defaultPreferences}
      onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onOpenSeason={vi.fn()} />
  </QueryClientProvider>);
}

// The details stay on their way until the test answers.
function holdDetails() {
  let answer!: (detail: CatalogDetail) => void;
  vi.mocked(getCatalogDetail).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  return (detail: CatalogDetail) => answer(detail);
}

beforeEach(() => {
  vi.mocked(getCatalogStructure).mockResolvedValue({ kind: "series", provider: "tmdb", selected_group: "", groups: [], items: [], related: [] });
});

test("상세 응답 전 → 제목과 포스터는 바로 표시하고 추가는 막음", () => {
  holdDetails();
  renderDetail(film);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("멀리 간 항해");
  expect(screen.getByRole("img", { name: t("detail.hero.poster", { title: "멀리 간 항해" }) })).toHaveAttribute("src", "/voyage.jpg");
  expect(screen.getByRole("button", { name: ko.detail.catalog.add })).toBeDisabled();
  expect(screen.getByRole("button", { name: ko.detail.catalog.addToList })).toBeDisabled();
  expect(screen.getByRole("heading", { level: 2, name: ko.detail.credits.cast })).toBeInTheDocument();
  expect(screen.getByText(ko.detail.loading.detail)).toBeInTheDocument();
});

test("상세 응답 도착 → 같은 화면에서 내용과 추가 버튼 활성화", async () => {
  const answer = holdDetails();
  renderDetail(film);
  const hero = screen.getByRole("heading", { level: 1 }).closest("header");
  answer(catalogDetail({ catalog: { ...emptyCatalog, overview: { description: "폭풍을 건너는 이야기", genres: [], rating: null, source_material: null } } }));
  expect(await screen.findByText("폭풍을 건너는 이야기")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 }).closest("header")).toBe(hero);
  expect(screen.getByRole("button", { name: ko.detail.catalog.add })).toBeEnabled();
  expect(screen.queryByRole("heading", { level: 2, name: ko.detail.credits.cast })).not.toBeInTheDocument();
});

test("AniList 작품 → 캐릭터 자리", () => {
  holdDetails();
  renderDetail(searchResult({ media_type: "anime", source: { provider: "anilist", id: "2", url: "" } }));
  expect(screen.getByRole("heading", { level: 2, name: ko.detail.credits.characters })).toBeInTheDocument();
});

function renderBanner() {
  holdDetails();
  const { container } = renderDetail(searchResult({ images: { poster: { url: "" }, backdrop: { url: "/banner.jpg" } } }));
  const banner = container.querySelector("header img[src='/banner.jpg']")!;
  return { banner, skeleton: () => banner.parentElement!.querySelector("[aria-hidden='true']:not(img)") };
}

test("배너 이미지 → 페이드가 끝날 때까지 스켈레톤 유지", async () => {
  const { banner, skeleton } = renderBanner();
  let finish!: () => void;
  banner.getAnimations = () => [{ finished: new Promise<void>((resolve) => { finish = resolve; }) }] as unknown as Animation[];
  fireEvent.load(banner);
  expect(skeleton()).not.toBeNull();
  finish();
  await waitFor(() => expect(skeleton()).toBeNull());
});

test("배너 페이드 취소 또는 생략 → 스켈레톤 제거", async () => {
  const { banner, skeleton } = renderBanner();
  banner.getAnimations = () => [{ finished: Promise.reject(new Error("취소")) }] as unknown as Animation[];
  fireEvent.load(banner);
  await waitFor(() => expect(skeleton()).toBeNull());
});

test("배너 이미지 실패 → 스켈레톤 제거", () => {
  const { banner, skeleton } = renderBanner();
  fireEvent.error(banner);
  expect(skeleton()).toBeNull();
});

test("게임 → 출연진 자리 없음", () => {
  holdDetails();
  renderDetail(searchResult({ media_type: "game", source: { provider: "igdb", id: "3", url: "" } }));
  expect(screen.queryByRole("heading", { level: 2, name: ko.detail.credits.cast })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { level: 2, name: ko.detail.credits.characters })).not.toBeInTheDocument();
});

test("언어 변경 → 작품 정보의 언어 이름도 갱신", async () => {
  vi.mocked(getCatalogDetail).mockResolvedValue(catalogDetail({ catalog: {
    ...emptyCatalog, screen: { runtime: null, original_language: "en", format: null, broadcast_season: null,
      status: null, episode_count: null, released_at: null, ended_at: null }
  } }));
  renderDetail(film);
  expect(await screen.findByText("영어")).toBeInTheDocument();
  try {
    act(() => setLanguage("en"));
    expect(screen.getByText("English")).toBeInTheDocument();
    act(() => setLanguage("ko"));
    expect(screen.getByText("영어")).toBeInTheDocument();
  } finally {
    act(() => setLanguage("ko"));
  }
});
