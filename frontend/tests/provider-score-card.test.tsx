import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { getRating } from "../src/api/catalog";
import { HeroScoreSummary } from "../src/features/detail/MediaOverview";
import { ProviderScoreCard, rankingLabel } from "../src/features/detail/ProviderScoreCard";
import type { Rating } from "../src/types/media";
import { mediaItem } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getRating: vi.fn()
}));

// An anime scored by a hundred users: most gave it 80 or 90.
const site: Rating["sites"][number] = {
  site: "anilist",
  scope: "work",
  scores: [{ kind: "average", value: 84, scale: 100, count: null }, { kind: "mean", value: 82, scale: 100, count: null }],
  distribution: [{ score: 70, count: 10 }, { score: 80, count: 40 }, { score: 90, count: 50 }],
  rankings: [
    { rank: 12, kind: "popular", format: "TV", year: null, season: null },
    { rank: 3, kind: "rated", format: "TV", year: 2024, season: "SPRING" }
  ],
  counts: [{ kind: "listed", count: 15300 }, { kind: "favourites", count: 420 }],
  url: "https://anilist.co/anime/7"
};
const rated = (changes: Partial<typeof site> = {}): Rating => ({ source: "anilist", sites: [{ ...site, ...changes }] });
const anime = mediaItem({ media_type: "anime", source: { provider: "anilist", id: "7", url: "", supports_refresh: true, rating_sources: ["anilist"] } });

beforeEach(() => {
  vi.mocked(getRating).mockReset().mockResolvedValue(rated());
});

/** Opens the card and waits until the popover has opened, a frame after it mounts. */
async function openCard() {
  const card = screen.getByRole("button", { name: /AniList 평점/ });
  await userEvent.click(card);
  await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "true"));
  return card;
}

function renderCard(item = anime, score: number | null = 8.4) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProviderScoreCard item={item} score={score} />
    </QueryClientProvider>
  );
}

describe("제공처 평점 카드", () => {
  test("카드만 보임 → 평점 상세 요청 안 함", () => {
    renderCard();
    expect(screen.getByRole("button", { name: /AniList 평점/ })).toHaveAttribute("aria-expanded", "false");
    expect(getRating).not.toHaveBeenCalled();
  });

  test("누름 → 한 번 요청하고 평균/분포/순위/수/링크 표시", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /AniList 평점/ }));
    const panel = await screen.findByRole("dialog", { name: "AniList 평점 상세" });
    await within(panel).findByText("100명");
    expect(within(panel).getByText("단순 평균 8.2")).toBeInTheDocument();
    expect(getRating).toHaveBeenCalledOnce();
    expect(within(panel).getByRole("list", { name: "점수 분포" }).children).toHaveLength(3);
    expect(within(panel).getByText("9점 50명")).toBeInTheDocument();
    // Rated rankings come before popular ones.
    expect(within(panel).getAllByRole("listitem").filter((item) => item.textContent?.includes("위")).map((item) => item.textContent))
      .toEqual(["2024년 봄 TV 시리즈 평점 3위", "역대 TV 시리즈 인기 12위"]);
    // Only a top ten stands out.
    expect(within(panel).getByText("2024년 봄 TV 시리즈 평점 3위")).toHaveClass("ratingTop");
    expect(within(panel).getByText("역대 TV 시리즈 인기 12위")).not.toHaveClass("ratingTop");
    expect(within(panel).getByText("1.5만명")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: /AniList에서 보기/ })).toHaveAttribute("href", "https://anilist.co/anime/7");
  });

  test("Esc → 닫고 카드로 포커스", async () => {
    renderCard();
    const card = await openCard();
    await screen.findByText("100명");
    await userEvent.keyboard("{Escape}");
    expect(card).toHaveAttribute("aria-expanded", "false");
    expect(card).toHaveFocus();
  });

  test("요청 실패 → 오류 문구", async () => {
    vi.mocked(getRating).mockRejectedValue(new Error("평점을 불러오지 못했습니다"));
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /AniList 평점/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("평점을 불러오지 못했습니다");
  });

  test("점수 매긴 사람 없음 → 분포 없이 안내", async () => {
    vi.mocked(getRating).mockResolvedValue(rated({ scores: [], distribution: [] }));
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: /AniList 평점/ }));
    expect(await screen.findByText("아직 점수를 매긴 사람이 없어요")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "점수 분포" })).toBeNull();
  });

  test("평균 없음 → 카드는 \"-\"로, 눌러서 분포와 순위 보기", async () => {
    vi.mocked(getRating).mockResolvedValue(rated({ scores: [] }));
    renderCard(anime, null);
    expect(screen.getByRole("button", { name: /AniList 평점/ })).toHaveTextContent("AniList 평점-/ 10");
    await openCard();
    expect(await screen.findByText("100명")).toBeInTheDocument();
    expect(screen.getByText("역대 TV 시리즈 인기 12위")).toBeInTheDocument();
  });

  test("상세를 주지 않는 제공처 → 누를 수 없는 카드", () => {
    renderCard(mediaItem({ media_type: "movie" }));
    expect(screen.getByText("TMDB 평점")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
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
    expect(screen.queryAllByText("AniList 평점")).toHaveLength(cards);
  });
});

describe("순위 문구", () => {
  test.each([
    [{ rank: 1, kind: "rated", format: "MANGA", year: null, season: null }, "역대 만화 평점 1위"],
    [{ rank: 2, kind: "popular", format: "TV", year: 2023, season: null }, "2023년 TV 시리즈 인기 2위"],
    [{ rank: 5, kind: "rated", format: null, year: 2023, season: "FALL" }, "2023년 가을 평점 5위"]
  ] as const)("%o → %s", (ranking, label) => {
    expect(rankingLabel(ranking)).toBe(label);
  });
});

test("열린 뒤 다시 누름 → 닫힘, 다시 열어도 요청은 한 번", async () => {
  renderCard();
  const card = await openCard();
  await screen.findByText("100명");
  await userEvent.click(card);
  await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
  await userEvent.click(card);
  await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "true"));
  expect(getRating).toHaveBeenCalledOnce();
});
