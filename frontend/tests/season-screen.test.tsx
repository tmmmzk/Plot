import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { getCatalogCredits, getCatalogDetail, getCatalogGroupCredits, getCatalogStructure } from "../src/api/catalog";
import { SeasonScreen } from "../src/features/detail/SeasonScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { MediaStructure } from "../src/types/library";
import { catalogDetail, credits, entity, performer, searchResult } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getCatalogCredits: vi.fn(), getCatalogDetail: vi.fn(), getCatalogGroupCredits: vi.fn(), getCatalogStructure: vi.fn()
}));

const base = searchResult({ media_type: "tv", title: "가상 작품" });
const result = { ...base, images: { ...base.images, poster: { ...base.images.poster, url: "/series.jpg" } } };
const groups: MediaStructure["groups"] = [
  { id: "1", number: 1, title: "가상 작품", description: "첫 시즌 줄거리", poster_url: "/season-1.jpg", item_count: 8 },
  { id: "2", number: 2, title: "1부: 별도 이름", description: "둘째 시즌 줄거리", poster_url: "/season-2.jpg", item_count: 10 }
];
// Each season's cast is its own: one actor per season, and more than the preview so the full list opens.
const seasonCast = (season: string) => credits({ performers: [performer(entity(`시즌 ${season} 배우`, { id: season }), ["역할"])], performerTotal: 40 });
const structureFor = (season: string): MediaStructure => ({
  kind: "episodes", provider: "tmdb", selected_group: season, groups, related: [],
  items: [{ id: season, number: 1, title: `선택한 시즌 ${season} 에피소드`, description: "", image_url: "", external_url: "", released_at: null, duration_minutes: null, publishers: [] }]
});

// Requests wait here until the test lets them through: a season's by its number, its cast's as "cast:N".
let held: Map<string, () => void>;
const reply = <T,>(key: string, value: () => T) =>
  held.has(key) ? new Promise<T>((resolve) => held.set(key, () => resolve(value()))) : Promise.resolve(value());

beforeEach(() => {
  held = new Map();
  // The series' own cast, which a season page never shows.
  vi.mocked(getCatalogDetail).mockResolvedValue(catalogDetail({ catalog: { ...catalogDetail().catalog, credits: credits({ performers: [performer(entity("시리즈 배우", { id: "99" }), ["역할"])] }) } }));
  vi.mocked(getCatalogCredits).mockResolvedValue({ items: [], next: null, state: "complete" });
  vi.mocked(getCatalogStructure).mockImplementation((_result, _signal, season = "") => reply(season || "1", () => structureFor(season || "1")));
  vi.mocked(getCatalogGroupCredits).mockImplementation((_result, season) => reply(`cast:${season}`, () => seasonCast(season)));
});

// Like the app, the page is not remade for another season.
function CatalogSeason({ initial = "1", onOpenSeries = vi.fn() }: { initial?: string; onOpenSeries?: () => void }) {
  const [season, setSeason] = useState(initial);
  return <SeasonScreen target={{ kind: "catalog", result }} season={season} library={[]}
    preferences={defaultPreferences} onSeasonChanged={setSeason} onOpenSeries={onOpenSeries}
    onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onRemoved={vi.fn()} />;
}

const busyFacts = () => document.querySelector("dl[aria-busy='true']");

function renderSeason(initial?: string, onOpenSeries?: () => void) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CatalogSeason initial={initial} onOpenSeries={onOpenSeries} /></QueryClientProvider>);
}

async function chooseSeason(current: string, next: string) {
  await userEvent.click(screen.getByRole("button", { name: t("detail.season.selection", { label: t("media.seasons.number", { number: current }) }) }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: ko.detail.season.select })).getByRole("button", { name: new RegExp(`^${t("media.seasons.number", { number: next })}(,|$)`) }));
}

test("카탈로그 시즌 전환 → 작품 제목은 유지하고 에피소드는 선택 시즌으로 변경", async () => {
  renderSeason();
  expect(await screen.findByRole("heading", { name: "가상 작품", level: 1 })).toBeInTheDocument();
  await screen.findByText("선택한 시즌 1 에피소드");
  await chooseSeason("1", "2");
  expect(await screen.findByText("선택한 시즌 2 에피소드")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^가상 작품$/);
  expect(screen.getByRole("button", { name: t("detail.season.selection", { label: t("media.seasons.number", { number: 2 }) }) })).toBeInTheDocument();
  expect(screen.queryByText("선택한 시즌 1 에피소드")).not.toBeInTheDocument();
});

// The server colours the selected season, so the work's default response colours season 1 as well.
const colouredStructure = (season: string, colours: Record<string, string>): MediaStructure => {
  const structure = structureFor(season);
  return { ...structure, groups: structure.groups.map((group) => group.id === season ? { ...group, point_color: colours[season] } : group) };
};
const badgeColour = () => screen.getByText("드라마").parentElement?.style.getPropertyValue("--genre-point-color");

const renderColouredSeason = (seriesColour: string, seasonColours: Record<string, string>) => {
  vi.mocked(getCatalogDetail).mockResolvedValue(catalogDetail({
    catalog: { ...catalogDetail().catalog, overview: { description: "", genres: ["드라마"], rating: null, source_material: null } },
    images: { backdrop: { url: "" }, point_color: seriesColour }
  }));
  vi.mocked(getCatalogStructure).mockImplementation((_result, _signal, season = "") => reply(season || "1", () => colouredStructure(season || "1", seasonColours)));
  renderSeason();
};

test("시즌 화면 장르 배지 → 시즌 포스터 색, 다음 시즌 색이 올 때까지 앞 색 유지", async () => {
  renderColouredSeason("#336699", { "1": "#445566", "2": "#778899" });
  await screen.findByText("선택한 시즌 1 에피소드");
  await waitFor(() => expect(badgeColour()).toBe("#445566"));

  held.set("2", () => {});
  await chooseSeason("1", "2");
  expect(badgeColour()).toBe("#445566");
  await act(async () => held.get("2")?.());
  await waitFor(() => expect(badgeColour()).toBe("#778899"));
});

test("시즌 화면 장르 배지 → 다음 시즌에 색이 없으면 응답 뒤 앞 색을 버림", async () => {
  renderColouredSeason("", { "1": "#445566", "2": "" });
  await screen.findByText("선택한 시즌 1 에피소드");
  await waitFor(() => expect(badgeColour()).toBe("#445566"));

  held.set("2", () => {});
  await chooseSeason("1", "2");
  expect(badgeColour()).toBe("#445566");
  await act(async () => held.get("2")?.());
  await waitFor(() => expect(badgeColour()).toBe(""));
});

test("시즌 화면 제목 → 시리즈 화면으로 이동", async () => {
  const onOpenSeries = vi.fn();
  renderSeason("1", onOpenSeries);
  await userEvent.click(within(await screen.findByRole("heading", { name: "가상 작품", level: 1 })).getByRole("button"));
  expect(onOpenSeries).toHaveBeenCalledOnce();
});

test("아직 받지 않은 시즌으로 전환 → 머리 정보는 시즌 목록으로 바로, 에피소드/작품 정보만 로딩", async () => {
  renderSeason();
  await screen.findByText("선택한 시즌 1 에피소드");
  held.set("2", () => {});
  await chooseSeason("1", "2");

  // The page stays; the season's poster and synopsis come from the list, not the series.
  expect(screen.getByRole("heading", { name: "가상 작품", level: 1 })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: t("detail.hero.poster", { title: "가상 작품" }) })).toHaveAttribute("src", "/season-2.jpg");
  expect(screen.getByText("둘째 시즌 줄거리")).toBeInTheDocument();
  // The previous season's episodes and facts are not left under the new season.
  expect(screen.queryByText("선택한 시즌 1 에피소드")).not.toBeInTheDocument();
  expect(screen.getByText(ko.detail.loading.detail)).toBeInTheDocument();
  expect(busyFacts()).not.toBeNull();

  held.get("2")!();
  expect(await screen.findByText("선택한 시즌 2 에피소드")).toBeInTheDocument();
  expect(busyFacts()).toBeNull();
});

test("시즌 목록 전에 시즌 화면 진입 → 시리즈 포스터/줄거리 대신 로딩", async () => {
  held.set("1", () => {});
  held.set("2", () => {});
  renderSeason("2");
  expect(await screen.findByRole("heading", { name: "가상 작품", level: 1 })).toBeInTheDocument();
  expect(screen.queryByRole("img", { name: t("detail.hero.poster", { title: "가상 작품" }) })).not.toBeInTheDocument();
  expect(screen.queryByText(ko.common.artworkOption.noImage)).not.toBeInTheDocument();
  expect(busyFacts()).not.toBeNull();

  held.get("2")!();
  expect(await screen.findByText("선택한 시즌 2 에피소드")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: t("detail.hero.poster", { title: "가상 작품" }) })).toHaveAttribute("src", "/season-2.jpg");
});

test("목록에 없는 시즌 → 찾지 못했다고 표시", async () => {
  renderSeason("9");
  expect(await screen.findByText(ko.detail.season.notFound)).toBeInTheDocument();
});

test("시즌 출연진 → 시리즈 출연진 대신 그 시즌 것, 전체 목록도 그 시즌으로 요청", async () => {
  renderSeason();
  expect(await screen.findByText("시즌 1 배우")).toBeInTheDocument();
  expect(screen.queryByText("시리즈 배우")).not.toBeInTheDocument();
  held.set("cast:2", () => {});
  await chooseSeason("1", "2");
  // The first season's cast is not left under the second while it loads.
  expect(screen.queryByText("시즌 1 배우")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: ko.detail.credits.cast })).toBeInTheDocument();
  held.get("cast:2")!();
  expect(await screen.findByText("시즌 2 배우")).toBeInTheDocument();
  await userEvent.click(screen.getAllByRole("button", { name: ko.detail.credits.viewAll })[0]);
  await vi.waitFor(() => expect(getCatalogCredits).toHaveBeenCalled());
  expect(vi.mocked(getCatalogCredits).mock.lastCall?.[5]).toBe("2");
});

test("시즌 출연진 실패 → 에피소드와 작품 정보는 그대로, 출연진만 비움", async () => {
  vi.mocked(getCatalogGroupCredits).mockRejectedValue(new Error("출연진을 불러오지 못했습니다"));
  renderSeason();
  expect(await screen.findByText("선택한 시즌 1 에피소드")).toBeInTheDocument();
  await vi.waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: ko.detail.credits.cast })).not.toBeInTheDocument());
  expect(screen.queryByText("시리즈 배우")).not.toBeInTheDocument();
});

test("선택한 시즌만 실패 → 빈 목록이 아니라 오류와 다시 시도", async () => {
  renderSeason();
  await screen.findByText("선택한 시즌 1 에피소드");
  vi.mocked(getCatalogStructure).mockImplementation((_result, _signal, season = "") =>
    season === "2" ? Promise.reject(new Error("시즌을 불러오지 못했습니다")) : Promise.resolve(structureFor(season || "1")));
  await chooseSeason("1", "2");
  expect(await screen.findByText("시즌을 불러오지 못했습니다")).toBeInTheDocument();
  expect(screen.queryByText(ko.detail.structure.noRegisteredEpisodes)).not.toBeInTheDocument();
  vi.mocked(getCatalogStructure).mockImplementation((_result, _signal, season = "") => Promise.resolve(structureFor(season || "1")));
  await userEvent.click(screen.getByRole("button", { name: ko.detail.retry }));
  expect(await screen.findByText("선택한 시즌 2 에피소드")).toBeInTheDocument();
});
