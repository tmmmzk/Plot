import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { getRating } from "../src/api/catalog";
import { ApiError } from "../src/api/client";
import { HeroScoreSummary } from "../src/features/detail/MediaOverview";
import { ProviderScoreCard, rankingLabel } from "../src/features/detail/ProviderScoreCard";
import type { Rating } from "../src/types/media";
import { mediaItem } from "./factories";
import { findOpenPopover } from "./popover";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getRating: vi.fn()
}));

// An anime scored by a hundred users: most gave it 80 or 90.
const rating: Rating = {
  source: "anilist",
  score: { value: 84, scale: 100 },
  mean: { value: 82, scale: 100 },
  scored: 100,
  listed: 15300,
  favourites: 420,
  distribution: [{ score: 70, count: 10 }, { score: 80, count: 40 }, { score: 90, count: 50 }],
  statuses: { planned: 300, in_progress: 120, completed: 480, paused: 50, dropped: 50 },
  rankings: [
    { rank: 12, kind: "popular", format: "TV", year: null, season: null },
    { rank: 3, kind: "rated", format: "TV", year: 2024, season: "SPRING" }
  ],
  url: "https://anilist.co/anime/7"
};
const rated = (changes: Partial<Rating> = {}): Rating => ({ ...rating, ...changes });
const anime = mediaItem({ media_type: "anime", source: { provider: "anilist", id: "7", url: "", supports_refresh: true, rating_sources: ["anilist"] } });

beforeEach(() => {
  vi.mocked(getRating).mockReset().mockResolvedValue(rated());
});

/** Opens the card and waits until the popover has opened, a frame after it mounts. */
async function openCard() {
  const card = screen.getByRole("button", { name: new RegExp(t("detail.rating.provider", { source: ko.media.providers.anilist })) });
  await userEvent.click(card);
  await findOpenPopover();
  return card;
}

function renderCard(item = anime, score: number | null = 8.4) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProviderScoreCard item={item} score={score} />
    </QueryClientProvider>
  );
}

/** Opens a site's line in the open popover. */
async function openSite(name: RegExp) {
  const line = await within(screen.getByRole("list", { name: ko.detail.rating.sites })).findByRole("button", { name });
  await userEvent.click(line);
  expect(line).toHaveAttribute("aria-expanded", "true");
  return line;
}

describe("제공처 평점 카드", () => {
  test("카드만 보임 → 평점 상세 요청 안 함", () => {
    renderCard();
    expect(screen.getByRole("button", { name: new RegExp(t("detail.rating.provider", { source: ko.media.providers.anilist })) })).toHaveAttribute("aria-expanded", "false");
    expect(getRating).not.toHaveBeenCalled();
  });

  test("누름 → 한 번 요청하고 사이트 줄에 점수/수만 접힌 채로 표시", async () => {
    renderCard();
    await openCard();
    const sites = screen.getByRole("list", { name: ko.detail.rating.sites });
    const line = await within(sites).findByRole("button", { name: /AniList/ });
    expect(line).toHaveTextContent(`AniList8.4/ 10${t("detail.credits.count", { count: 100 })}`);
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: ko.detail.rating.distribution })).toBeNull();
    expect(getRating).toHaveBeenCalledOnce();
  });

  test("사이트 줄 누름 → 분포/순위/수/링크 펼침", async () => {
    renderCard();
    await openCard();
    await openSite(/AniList/);
    const panel = screen.getByRole("dialog", { name: t("detail.rating.providerDetails", { source: "AniList" }) });
    expect(within(panel).getByText(t("detail.rating.scored", { count: "100" }))).toBeInTheDocument();
    expect(within(panel).getByText(t("detail.rating.mean", { score: "8.2" }))).toBeInTheDocument();
    expect(within(panel).getByRole("list", { name: ko.detail.rating.distribution }).children).toHaveLength(3);
    expect(within(panel).getByText(t("detail.rating.scoreCount", { score: "9", count: "50" }))).toBeInTheDocument();
    // Rated rankings come before popular ones.
    expect(within(within(panel).getByRole("list", { name: ko.detail.rating.ranks })).getAllByRole("listitem").map((item) => item.textContent))
      .toEqual([`${t("detail.rating.yearSeason", { year: 2024, season: ko.media.seasons.spring })} ${ko.media.formats.tv} ${ko.detail.rating.rated} ${t("detail.rating.rank", { rank: 3 })}`, `${ko.detail.rating.allTime} ${ko.media.formats.tv} ${ko.detail.rating.popular} ${t("detail.rating.rank", { rank: 12 })}`]);
    // Only a top ten stands out.
    expect(within(panel).getByText(`${t("detail.rating.yearSeason", { year: 2024, season: ko.media.seasons.spring })} ${ko.media.formats.tv} ${ko.detail.rating.rated} ${t("detail.rating.rank", { rank: 3 })}`)).toHaveClass("ratingTop");
    expect(within(panel).getByText(`${ko.detail.rating.allTime} ${ko.media.formats.tv} ${ko.detail.rating.popular} ${t("detail.rating.rank", { rank: 12 })}`)).not.toHaveClass("ratingTop");
    expect(within(panel).getByText(t("detail.credits.count", { count: "1.5만" }))).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: new RegExp(t("detail.rating.openSource", { name: "AniList" })) })).toHaveAttribute("href", "https://anilist.co/anime/7");
  });

  test("사이트 줄 펼침 → 기록 상태별 수와 비율 표시", async () => {
    renderCard();
    await openCard();
    await openSite(/AniList/);
    expect(within(screen.getByRole("list", { name: ko.detail.rating.statuses })).getAllByRole("listitem").map((item) => item.textContent))
      .toEqual([`${ko.media.statuses.inProgress} ${t("detail.credits.count", { count: 120 })} 12%`, `${ko.media.statuses.planned} ${t("detail.credits.count", { count: 300 })} 30%`, `${ko.media.statuses.completed} ${t("detail.credits.count", { count: 480 })} 48%`, `${ko.media.statuses.paused} ${t("detail.credits.count", { count: 50 })} 5%`, `${ko.media.statuses.dropped} ${t("detail.credits.count", { count: 50 })} 5%`]);
  });

  test("기록 상태를 주지 않는 사이트 → 상태 목록 없음", async () => {
    vi.mocked(getRating).mockResolvedValue(rated({ statuses: null }));
    renderCard();
    await openCard();
    await openSite(/AniList/);
    expect(screen.queryByRole("list", { name: ko.detail.rating.statuses })).toBeNull();
  });

  test("Esc → 닫고 카드로 포커스", async () => {
    renderCard();
    const card = await openCard();
    await screen.findByText(t("detail.credits.count", { count: "100" }));
    await userEvent.keyboard("{Escape}");
    expect(card).toHaveAttribute("aria-expanded", "false");
    expect(card).toHaveFocus();
  });

  test("요청 실패 → 그 사이트 줄에 실패 표시", async () => {
    vi.mocked(getRating).mockRejectedValue(new Error("평점을 불러오지 못했습니다"));
    renderCard();
    await openCard();
    expect(await within(screen.getByRole("list", { name: ko.detail.rating.sites })).findByText(ko.detail.rating.loadFailed)).toBeInTheDocument();
  });

  test("점수 매긴 사람 없음 → 펼치면 분포 없이 안내", async () => {
    vi.mocked(getRating).mockResolvedValue(rated({ score: null, mean: null, scored: null, distribution: [] }));
    renderCard();
    await openCard();
    await openSite(/AniList/);
    expect(screen.getByText(ko.detail.rating.noRatings)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: ko.detail.rating.distribution })).toBeNull();
  });

  test("평균 없음 → 카드와 줄은 \"-\"로, 펼쳐서 분포와 순위 보기", async () => {
    vi.mocked(getRating).mockResolvedValue(rated({ score: null, mean: null }));
    renderCard(anime, null);
    expect(screen.getByRole("button", { name: new RegExp(t("detail.rating.provider", { source: ko.media.providers.anilist })) })).toHaveTextContent(`${t("detail.rating.provider", { source: "AniList" })}- / 10`);
    await openCard();
    expect(await openSite(/AniList/)).toHaveTextContent(`AniList-/ 10${t("detail.credits.count", { count: 100 })}`);
    expect(screen.getByText(`${ko.detail.rating.allTime} ${ko.media.formats.tv} ${ko.detail.rating.popular} ${t("detail.rating.rank", { rank: 12 })}`)).toBeInTheDocument();
  });

  test("상세를 주지 않는 제공처 → 누를 수 없는 카드", () => {
    renderCard(mediaItem({ media_type: "movie" }));
    expect(screen.getByText(t("detail.rating.provider", { source: "TMDB" }))).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("여러 평점 출처", () => {
  const both = mediaItem({ media_type: "anime", source: { ...anime.source, rating_sources: ["anilist", "myanimelist"] } });
  const mal: Rating = {
    source: "myanimelist", score: { value: 8.1, scale: 10 }, mean: null, scored: 2400, listed: null, favourites: null,
    distribution: [], statuses: null, rankings: [{ rank: 41, kind: "rated", format: null, year: null, season: null }], url: "https://myanimelist.net/anime/9"
  };
  const notFound = new ApiError("이 평점 사이트에 작품의 평점이 없습니다", 404);

  test("출처 둘 → 각각 요청하고 줄 둘, 분포 없는 사이트도 점수 매긴 수 표시", async () => {
    vi.mocked(getRating).mockImplementation(async (source) => source === "myanimelist" ? mal : rated());
    renderCard(both);
    await openCard();
    const line = await openSite(/MyAnimeList/);
    expect(line).toHaveTextContent(`MyAnimeList8.1/ 10${t("detail.credits.count", { count: "2.4천" })}`);
    expect(screen.getByRole("link", { name: new RegExp(t("detail.rating.openSource", { name: "MyAnimeList" })) })).toHaveAttribute("href", "https://myanimelist.net/anime/9");
    expect(screen.getByText(t("detail.rating.scored", { count: "2,400" }))).toBeInTheDocument();
    expect(screen.getByText(`${ko.detail.rating.allTime} ${ko.detail.rating.rated} ${t("detail.rating.rank", { rank: 41 })}`)).toBeInTheDocument();
    expect(vi.mocked(getRating).mock.calls.map(([source]) => source)).toEqual(["anilist", "myanimelist"]);
  });

  test("다른 줄 펼침 → 앞 줄은 접힘", async () => {
    vi.mocked(getRating).mockImplementation(async (source) => source === "myanimelist" ? mal : rated());
    renderCard(both);
    await openCard();
    const anilist = await openSite(/AniList/);
    await openSite(/MyAnimeList/);
    expect(anilist).toHaveAttribute("aria-expanded", "false");
  });

  test("한 출처에 작품 없음 → 오류 없이 다른 출처 줄만 표시", async () => {
    vi.mocked(getRating).mockImplementation(async (source) => { if (source === "myanimelist") throw notFound; return rated(); });
    renderCard(both);
    await openCard();
    const sites = screen.getByRole("list", { name: ko.detail.rating.sites });
    await within(sites).findByRole("button", { name: /AniList/ });
    await waitFor(() => expect(within(sites).getAllByRole("listitem")).toHaveLength(1));
    expect(screen.queryByText(ko.detail.rating.loadFailed)).toBeNull();
  });

  test("모든 출처에 작품 없음 → 평점이 없다는 안내", async () => {
    vi.mocked(getRating).mockRejectedValue(notFound);
    renderCard(both);
    await openCard();
    expect(await screen.findByText(ko.detail.rating.notFound)).toBeInTheDocument();
    expect(screen.queryByText(ko.detail.rating.loadFailed)).toBeNull();
  });
});

describe("점수 줄", () => {
  // No average yet, as before a work airs.
  test.each([
    [["anilist"] as const, 1],
    [[] as const, 0]
  ])("평균 없음 + 평점 출처 %o → 제공처 카드 %i개", (sources, cards) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <HeroScoreSummary item={mediaItem({ media_type: "anime", source: { ...anime.source, rating_sources: [...sources] } })} />
      </QueryClientProvider>
    );
    expect(screen.queryAllByText(t("detail.rating.provider", { source: ko.media.providers.anilist }))).toHaveLength(cards);
  });
});

describe("순위 문구", () => {
  test.each([
    [{ rank: 1, kind: "rated", format: "MANGA", year: null, season: null }, `${ko.detail.rating.allTime} ${ko.media.formats.manga} ${ko.detail.rating.rated} ${t("detail.rating.rank", { rank: 1 })}`],
    [{ rank: 2, kind: "popular", format: "TV", year: 2023, season: null }, `${t("detail.rating.year", { year: 2023 })} ${ko.media.formats.tv} ${ko.detail.rating.popular} ${t("detail.rating.rank", { rank: 2 })}`],
    [{ rank: 5, kind: "rated", format: null, year: 2023, season: "FALL" }, `${t("detail.rating.yearSeason", { year: 2023, season: ko.media.seasons.fall })} ${ko.detail.rating.rated} ${t("detail.rating.rank", { rank: 5 })}`]
  ] as const)("%o → %s", (ranking, label) => {
    expect(rankingLabel(t, ranking)).toBe(label);
  });
});

test("열린 뒤 다시 누름 → 닫힘, 다시 열어도 요청은 한 번", async () => {
  renderCard();
  const card = await openCard();
  await screen.findByText(t("detail.credits.count", { count: "100" }));
  await userEvent.click(card);
  await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
  await userEvent.click(card);
  await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "true"));
  expect(getRating).toHaveBeenCalledOnce();
});
