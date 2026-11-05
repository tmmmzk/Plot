import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { getStatsSummary } from "../src/api/activity";
import { ScoreRankingPanel } from "../src/features/stats/StatsPanels";
import { StatsScreen } from "../src/features/stats/StatsScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { StatsSummary } from "../src/types/activity";
import type { LibraryRecord } from "../src/types/library";
import { libraryRecord, workScope } from "./factories";

vi.mock("../src/api/activity", () => ({ getStatsSummary: vi.fn(), getStatsReplay: vi.fn() }));
// The backdrop animates on a canvas jsdom does not draw.
vi.mock("../src/components/dither/DitherBackdrop", async (original) => ({ ...await original<typeof import("../src/components/dither/DitherBackdrop")>(), DitherBackdrop: () => null }));
// The charts draw with Recharts in a browser; here they show what they were handed.
const charts = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));
vi.mock("../src/features/stats/StatsCharts", () => ({ default: (props: Record<string, unknown>) => { charts.props = props; return <p>차트</p>; } }));

const record = (id: number, title: string, category: LibraryRecord["item"]["classification"]["effective"], playthrough = 1) =>
  libraryRecord({ id, scope: workScope({ playthrough }), item: { id, title, media_type: category } });

describe("통계 화면", () => {
  // A rewatch without a score yet keeps its earlier score; the library row only shows the work.
  const rescored = { ...record(2, "다시 본 애니", "anime", 2), score: null };
  const summary: StatsSummary = {
    work_count: 3, completed_count: 1, average_score: 7.5, recorded_minutes: 90.4,
    status_counts: [{ category: "anime", status: "completed", count: 1 }, { category: "anime", status: "planned", count: 1 }, { category: "movie", status: "planned", count: 1 }],
    score_distribution: [{ category: "anime", score_point: 9, count: 1 }, { category: "movie", score_point: 6, count: 1 }],
    score_ranking: [{ id: 2, score: 9 }, { id: 404, score: 8 }, { id: 3, score: 6 }]
  };
  async function show() {
    vi.mocked(getStatsSummary).mockResolvedValue(summary);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <StatsScreen entriesById={new Map([[2, rescored], [3, record(3, "한 번 본 영화", "movie")]])} onOpenReplay={() => {}} preferences={defaultPreferences} />
      </QueryClientProvider>
    );
    await screen.findByText("차트");
  }

  test("분야/상태 비율 → 서버 집계 그대로", async () => {
    await show();
    const pairs = (key: string) => (charts.props[key] as Array<{ key: string; value: number }>).map(({ key: name, value }) => [name, value]);
    expect(pairs("mediaRatio")).toEqual([["movie", 1], ["anime", 2]]);
    expect(pairs("progressRatio")).toEqual([["planned", 2], ["completed", 1]]);
  });

  test("분야별 상태 막대 → 상태마다 수", async () => {
    await show();
    expect((charts.props.mediaStatus as Array<{ name: string }>).find((bar) => bar.name === ko.media.categories.anime))
      .toEqual({ name: ko.media.categories.anime, in_progress: 0, planned: 1, completed: 1, paused: 0, dropped: 0 });
  });

  test("점수 분포 → 점수 칸마다 분야별 수", async () => {
    await show();
    const distribution = charts.props.scoreDistribution as Array<Record<string, number>>;
    expect([distribution[9].anime, distribution[6].movie]).toEqual([1, 1]);
  });

  test("최고 평점 → 라이브러리에 없는 기록은 빼고, 점수는 서버 것", async () => {
    await show();
    const ranking = screen.getByRole("heading", { name: ko.stats.ranking.title }).closest("section")!;
    const rows = within(ranking).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringMatching(/다시 본 애니.*9/), expect.stringMatching(/한 번 본 영화.*6/)]);
  });
});

describe("최고 평점", () => {
  // Eleven anime, two of them at 10, and one film.
  const entries = Array.from({ length: 12 }, (_, index) => ({
    record: record(index + 1, `작품 ${index + 1}`, index < 11 ? "anime" : "movie"), score: index < 2 ? 10 : 9 - index / 10
  }));
  async function animeOnly() {
    render(<ScoreRankingPanel entries={entries} />);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: ko.stats.ranking.category }), "anime");
  }

  test("분야 고름 → 그 분야만 10개", async () => {
    await animeOnly();
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByText("작품 12")).not.toBeInTheDocument();
  });

  test("같은 점수 → 같은 순위", async () => {
    await animeOnly();
    expect(screen.getAllByLabelText(new RegExp(`^${ko.detail.rating.rank.replace("{rank}", "\\d+")}$`)).slice(0, 3).map((rank) => rank.getAttribute("aria-label"))).toEqual([t("detail.rating.rank", { rank: 1 }), t("detail.rating.rank", { rank: 1 }), t("detail.rating.rank", { rank: 2 })]);
  });

  test("10개 넘음 → 전부 보기 버튼에 전체 수", async () => {
    await animeOnly();
    expect(screen.getByRole("button", { name: t("stats.ranking.showAll", { count: 11 }) })).toBeInTheDocument();
  });
});
