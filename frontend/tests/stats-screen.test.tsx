import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

import { getStatsRanking, getStatsSummary } from "../src/api/activity";
import { ScoreRankingPanel } from "../src/features/stats/StatsPanels";
import { StatsScreen } from "../src/features/stats/StatsScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";
import type { StatsRanking, StatsSummary } from "../src/types/activity";
import type { LibraryRecord } from "../src/types/library";
import { libraryRecord, workScope } from "./factories";

vi.mock("../src/api/activity", () => ({ getStatsSummary: vi.fn(), getStatsRanking: vi.fn(), getStatsReplay: vi.fn() }));
// The backdrop animates on a canvas jsdom does not draw.
vi.mock("../src/components/dither/DitherBackdrop", async (original) => ({ ...await original<typeof import("../src/components/dither/DitherBackdrop")>(), DitherBackdrop: () => null }));
// The charts draw with Recharts in a browser; here they show what they were handed.
const charts = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));
vi.mock("../src/features/stats/StatsCharts", () => ({ default: (props: Record<string, unknown>) => { charts.props = props; return <p>차트</p>; } }));

const record = (id: number, title: string, category: LibraryRecord["item"]["classification"]["effective"], playthrough = 1) =>
  libraryRecord({ id, scope: workScope({ playthrough }), item: { id, title, media_type: category } });

// The server's ranking: its pages of the category asked for, or of all.
function rankingServer(items: StatsRanking["items"]) {
  vi.mocked(getStatsRanking).mockImplementation(async (category, offset, limit) => {
    const ranked = items.filter(({ record: row }) => !category || row.item.classification.effective === category);
    const more = offset + limit < ranked.length;
    return { items: ranked.slice(offset, offset + limit), total: ranked.length, next_offset: more ? offset + limit : null };
  });
}

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe("통계 화면", () => {
  // A rewatch without a score yet keeps its earlier score; the library row only shows the work.
  const rescored = { ...record(2, "다시 본 애니", "anime", 2), score: null };
  beforeEach(() => rankingServer([{ record: rescored, score: 9 }, { record: record(3, "한 번 본 영화", "movie"), score: 6 }]));
  const summary: StatsSummary = {
    work_count: 3, completed_count: 1, average_score: 7.5, recorded_minutes: 90.4,
    status_counts: [{ category: "anime", status: "completed", count: 1 }, { category: "anime", status: "planned", count: 1 }, { category: "movie", status: "planned", count: 1 }],
    score_distribution: [{ category: "anime", score_point: 9, count: 1 }, { category: "movie", score_point: 6, count: 1 }]
  };
  async function show() {
    vi.mocked(getStatsSummary).mockResolvedValue(summary);
    render(
      <QueryClientProvider client={client()}>
        <StatsScreen onOpenReplay={() => {}} preferences={defaultPreferences} />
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

  test("최고 평점 → 서버가 준 카드와 점수, 분류는 점수가 있는 것만", async () => {
    await show();
    const ranking = screen.getByRole("heading", { name: ko.stats.ranking.title }).closest("section")!;
    const rows = await within(ranking).findAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringMatching(/다시 본 애니.*9/), expect.stringMatching(/한 번 본 영화.*6/)]);
    const options = within(within(ranking).getByRole("combobox")).getAllByRole("option").map((option) => option.getAttribute("value"));
    expect(options.slice(1)).toEqual(["movie", "anime"]);
  });
});

describe("최고 평점", () => {
  // Eleven anime, two of them at 10 and the last two at 8, and one film.
  const entries = Array.from({ length: 12 }, (_, index) => ({
    record: record(index + 1, `작품 ${index + 1}`, index < 11 ? "anime" : "movie"), score: index < 2 ? 10 : index >= 9 ? 8 : 9 - index / 10
  }));
  async function animeOnly(shared = client()) {
    rankingServer(entries);
    render(<QueryClientProvider client={shared}><ScoreRankingPanel categories={["anime", "movie"]} /></QueryClientProvider>);
    await screen.findAllByRole("listitem");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: ko.stats.ranking.category }), "anime");
    await waitFor(() => expect(screen.queryByText("작품 12")).not.toBeInTheDocument());
  }
  const ranks = (within: HTMLElement) => [...within.querySelectorAll("[aria-label]")]
    .map((rank) => rank.getAttribute("aria-label"))
    .filter((label) => new RegExp(`^${ko.detail.rating.rank.replace("{rank}", "\\d+")}$`).test(label ?? ""));

  test("분야 고름 → 서버에 그 분야의 앞쪽 10개만", async () => {
    await animeOnly();
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(getStatsRanking).toHaveBeenLastCalledWith("anime", 0, 10, expect.anything());
  });

  test("같은 점수 → 같은 순위", async () => {
    await animeOnly();
    expect(ranks(document.body).slice(0, 3)).toEqual([t("detail.rating.rank", { rank: 1 }), t("detail.rating.rank", { rank: 1 }), t("detail.rating.rank", { rank: 2 })]);
  });

  test("다시 받다 실패 → 받아 둔 순위와 함께 다시 시도", async () => {
    const shared = client();
    await animeOnly(shared);
    vi.mocked(getStatsRanking).mockRejectedValue(new Error("순위를 불러오지 못했습니다"));

    await shared.invalidateQueries();

    expect(await screen.findByText("순위를 불러오지 못했습니다")).toBeInTheDocument();
    expect([screen.getAllByRole("listitem").length, screen.getByRole("button", { name: ko.app.retry })]).toEqual([10, expect.anything()]);
  });

  test("10개 넘음 → 전부 보기 버튼에 서버의 전체 수", async () => {
    await animeOnly();
    expect(screen.getByRole("button", { name: t("stats.ranking.showAll", { count: 11 }) })).toBeInTheDocument();
  });

  // The end of the dialog's list is in view from the start, or from when the test scrolls to it.
  function endInView(fromStart = true) {
    let inView = fromStart;
    const watching = new Set<{ seen: IntersectionObserverCallback; target: Element }>();
    const Observer = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      private watched?: { seen: IntersectionObserverCallback; target: Element };
      constructor(private readonly seen: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.watched = { seen: this.seen, target };
        watching.add(this.watched);
        this.seen([{ isIntersecting: inView, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      disconnect() { if (this.watched) watching.delete(this.watched); }
    } as unknown as typeof IntersectionObserver;
    onTestFinished(() => { globalThis.IntersectionObserver = Observer; });
    return () => act(() => {
      inView = true;
      for (const { seen, target } of watching) seen([{ isIntersecting: true, target } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
  }

  // Sixty anime in pairs of equal scores; the 50th and 51st tie across the dialog's first page.
  const many = Array.from({ length: 60 }, (_, index) => ({ record: record(index + 1, `긴 작품 ${index + 1}`, "anime"), score: 10 - Math.floor((index + 1) / 2) / 10 }));
  const showAll = () => userEvent.click(screen.getByRole("button", { name: t("stats.ranking.showAll", { count: 60 }) }));
  async function manyShown(shared = client()) {
    rankingServer(many);
    const shown = render(<QueryClientProvider client={shared}><ScoreRankingPanel categories={["anime"]} /></QueryClientProvider>);
    await screen.findAllByRole("listitem");
    return shown;
  }
  const asked = () => vi.mocked(getStatsRanking).mock.calls.map(([category, offset, limit]) => [category, offset, limit]);

  test("전부 보기 → 창의 페이지를 처음부터, 끝이 보이면 다음 페이지, 페이지를 넘는 동점도 같은 순위", async () => {
    endInView();
    await manyShown();
    vi.mocked(getStatsRanking).mockClear();

    await showAll();

    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("긴 작품 60");
    expect(asked()).toEqual([[null, 0, 50], [null, 50, 50]]);
    const shown = ranks(dialog);
    expect([shown.length, shown[49]]).toEqual([60, shown[50]]);
  });

  test("창의 첫 페이지가 오기 전 → 패널의 줄을 보이고 다음 페이지는 기다림", async () => {
    endInView();
    await manyShown();
    const read = vi.mocked(getStatsRanking).getMockImplementation()!;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(getStatsRanking).mockImplementation(async (...args) => { await held; return read(...args); });
    vi.mocked(getStatsRanking).mockClear();

    await showAll();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(10);
    expect(asked()).toEqual([[null, 0, 50]]);

    release();
    await within(dialog).findByText("긴 작품 60");
    expect(asked()).toEqual([[null, 0, 50], [null, 50, 50]]);
  });

  test("창을 다시 받는 중 끝이 보임 → 다시 받기가 끝난 뒤 다음 페이지", async () => {
    const scrollToEnd = endInView(false);
    const shared = client();
    await manyShown(shared);
    await showAll();
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("긴 작품 50");
    const read = vi.mocked(getStatsRanking).getMockImplementation()!;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(getStatsRanking).mockImplementation(async (...args) => { await held; return read(...args); });
    vi.mocked(getStatsRanking).mockClear();

    void shared.invalidateQueries();
    await waitFor(() => expect(asked()).toContainEqual([null, 0, 50]));
    await scrollToEnd();
    expect(asked().filter(([, offset]) => offset === 50)).toEqual([]);

    release();
    await within(dialog).findByText("긴 작품 60");
    expect(asked()[asked().length - 1]).toEqual([null, 50, 50]);
  });

  test("창을 다시 받다 실패 → 다음 페이지 대신 다시 시도", async () => {
    const scrollToEnd = endInView(false);
    const shared = client();
    await manyShown(shared);
    await showAll();
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("긴 작품 50");
    vi.mocked(getStatsRanking).mockRejectedValue(new Error("순위를 불러오지 못했습니다"));
    vi.mocked(getStatsRanking).mockClear();

    await shared.invalidateQueries();
    expect(await within(dialog).findByText("순위를 불러오지 못했습니다")).toBeInTheDocument();
    await scrollToEnd();

    expect(within(dialog).getByRole("button", { name: ko.app.retry })).toBeInTheDocument();
    expect(asked().filter(([, offset]) => offset !== 0)).toEqual([]);
  });

  test.each([["창을 닫음", false], ["창을 연 채 화면을 떠남", true]])("%s → 다음에 다시 받을 때 패널의 앞쪽 10개만", async (_, leave) => {
    endInView();
    const shared = client();
    const { unmount } = await manyShown(shared);
    await showAll();
    await within(await screen.findByRole("dialog")).findByText("긴 작품 60");

    if (leave) unmount();
    else await userEvent.keyboard("{Escape}");
    // The dialog's pages go once it has left.
    await waitFor(() => expect(shared.getQueryCache().find({ queryKey: queryKeys.stats.ranking(null, "all") })).toBeUndefined());
    vi.mocked(getStatsRanking).mockClear();
    await shared.invalidateQueries();
    if (leave) render(<QueryClientProvider client={shared}><ScoreRankingPanel categories={["anime"]} /></QueryClientProvider>);
    await waitFor(() => expect(asked().length).toBeGreaterThan(0));

    expect(asked()).toEqual([[null, 0, 10]]);
  });
});
