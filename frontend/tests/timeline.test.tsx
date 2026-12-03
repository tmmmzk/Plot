import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { getTimeline } from "../src/api/activity";
import { TimelineScreen } from "../src/features/timeline/TimelineScreen";
import { defaultPreferences, storedMediaType } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";
import type { Timeline, TimelineItem, TimelineRecord } from "../src/types/activity";
import { endInView } from "./endInView";

vi.mock("../src/api/activity", () => ({ getTimeline: vi.fn() }));
// The heatmap reads its own data; this screen only places it.
vi.mock("../src/features/timeline/ActivityHeatmap", () => ({ default: () => null }));

// A series watched over one evening: two episodes of its first season, then a note on the work's second playthrough.
const harbor: TimelineItem = {
  id: 7, slug: "night-harbor", title: "밤의 항구", original_title: null, media_type: storedMediaType("tv"), release_year: 2024, progress_unit: "episode",
  source: { provider: "tmdb", id: "700", url: "" }, images: { poster: { url: "/images/media/7/poster/work" } },
  classification: { automatic: "tv", override: null, effective: "tv" }
};
const seasonOne = { id: 30, playthrough: 1, season_number: 1, season: { title: "시즌 1", poster_url: "/images/media/7/season/1" } };
const watch = (number: number): TimelineRecord => ({
  id: `episode-${number}`, activity_key: "episode:30:evening", kind: "episode", item_id: 7, record: seasonOne,
  episode: { number, title: `${number}화 제목` }, change: null, occurred_on: "2026-10-05", occurred_at: `2026-10-05T12:0${number}:00Z`
});
const note: TimelineRecord = {
  id: "activity-90", activity_key: "event:90", kind: "notes_changed", item_id: 7, record: { id: 31, playthrough: 2, season_number: null, season: null },
  episode: null, change: { before: false, after: true }, occurred_on: "2026-10-05", occurred_at: "2026-10-05T13:00:00Z"
};
const finished = (number: number): TimelineRecord => ({
  id: `completed-${number}`, activity_key: `completed:${number}`, kind: "completed", item_id: 7, change: null, episode: null,
  record: { ...seasonOne, id: 40 + number, season_number: number, season: { title: `시즌 ${number}`, poster_url: "" } },
  occurred_on: "2026-10-05", occurred_at: `2026-10-05T1${number}:00:00Z`
});
const month = (activity_count: number, episode_count: number) => [{ month: "2026-10", activity_count, work_count: 1, episode_count }];

const onOpenWork = vi.fn();
async function show(timeline: Omit<Timeline, "next_cursor">) {
  vi.mocked(getTimeline).mockResolvedValue({ ...timeline, next_cursor: null });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TimelineScreen onOpenWork={onOpenWork} preferences={{ ...defaultPreferences, time_format: "24h" }} />
    </QueryClientProvider>
  );
  return screen.findAllByRole("button", { name: new RegExp(`${ko.common.posterCards.openDetail.replace("{title} ", "")}$`) });
}

beforeEach(() => {
  onOpenWork.mockReset();
  vi.mocked(getTimeline).mockReset();
});

describe("타임라인", () => {
  const evening: Timeline = { items: [harbor], records: [note, watch(2), watch(1)], months: month(2, 2), next_cursor: null };

  test("읽기 실패 → 다시 시도로 다시 읽어 기록 표시", async () => {
    vi.mocked(getTimeline).mockRejectedValueOnce(new Error("기록 서버 응답 없음")).mockResolvedValueOnce(evening);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TimelineScreen onOpenWork={onOpenWork} preferences={defaultPreferences} />
      </QueryClientProvider>
    );
    await userEvent.click(await screen.findByRole("button", { name: ko.app.retry }));

    expect((await screen.findAllByText("밤의 항구")).length > 0).toBe(true);
    expect(screen.queryByText("기록 서버 응답 없음")).toBeNull();
  });

  test("같은 시즌 연속 시청 → 한 줄로 묶음", async () => {
    const rows = await show(evening);
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      t("timeline.action.openDetail", { title: harbor.title, action: ko.tracking.event.notes }), t("timeline.action.openDetail", { title: harbor.title, action: t("timeline.action.episodeRange", { season: `${t("media.seasons.number", { number: 1 })} `, first: 1, last: 2 }) })
    ]);
  });

  test("시즌 기록 → 시즌 포스터, 작품 기록 → 작품 포스터", async () => {
    const rows = await show(evening);
    // Posters are decoration beside the row's own label, so they have no name to find them by.
    expect(rows.map((row) => row.querySelector("img")?.getAttribute("src"))).toEqual(["/images/media/7/poster/work", "/images/media/7/season/1"]);
  });

  test("누르기 → 작품 기록은 작품 상세, 시즌 기록은 시즌 상세", async () => {
    const rows = await show(evening);
    for (const row of rows) await userEvent.click(row);
    expect(onOpenWork.mock.calls.map(([item, season]) => [item.slug, season])).toEqual([["night-harbor", null], ["night-harbor", 1]]);
  });

  test("달 머리 → 활동/작품/에피소드 수", async () => {
    await show(evening);
    expect(screen.getByText([t("timeline.monthSummary.activities", { count: 2 }), t("timeline.monthSummary.works", { count: 1 }), t("timeline.monthSummary.episodes", { count: 2 })].join(" · "))).toBeInTheDocument();
  });

  test("같은 시각의 활동 → 서버가 준 순서 그대로", async () => {
    const noteAt = (id: number, after: boolean) => ({ ...note, id: `activity-${id}`, activity_key: `event:${id}`, change: { before: !after, after } });
    const rows = await show({ items: [harbor], records: [noteAt(12, true), noteAt(9, false)], months: month(2, 0) });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      t("timeline.action.openDetail", { title: harbor.title, action: ko.tracking.event.notes }),
      t("timeline.action.openDetail", { title: harbor.title, action: ko.tracking.event.notesRemoved })
    ]);
  });

  test("끝낸 스페셜 → 시즌 0이 아니라 스페셜", async () => {
    const rows = await show({ items: [harbor], records: [finished(0)], months: month(1, 0) });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([t("timeline.action.openDetail", { title: harbor.title, action: t("timeline.action.completedSeason", { name: ko.media.seasons.special }) })]);
  });

  test("끝낸 시즌 → 번호에 맞는 조사", async () => {
    const rows = await show({ items: [harbor], records: [finished(3), finished(2)], months: month(2, 0) });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([t("timeline.action.openDetail", { title: harbor.title, action: t("timeline.action.completedSeason", { name: t("media.seasons.number", { number: 3 }) }) }), t("timeline.action.openDetail", { title: harbor.title, action: t("timeline.action.completedSeason", { name: t("media.seasons.number", { number: 2 }) }) })]);
  });

  test("목록 끝이 보이면 → 다음 페이지를 이어 받아 같은 달/같은 묶음에 붙임", async () => {
    const scrollToEnd = endInView(false);
    // The evening's watches fall on both sides of the page edge; the second page names the work again.
    vi.mocked(getTimeline)
      .mockResolvedValueOnce({ items: [harbor], records: [note, watch(2)], months: month(2, 2), next_cursor: "after-watch-2" })
      .mockResolvedValueOnce({ items: [harbor], records: [watch(1)], months: null, next_cursor: null });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TimelineScreen onOpenWork={onOpenWork} preferences={defaultPreferences} />
      </QueryClientProvider>
    );
    await screen.findByRole("button", { name: t("timeline.action.openDetail", { title: harbor.title, action: t("timeline.action.episodeNumbers", { season: `${t("media.seasons.number", { number: 1 })} `, numbers: 2 }) }) });
    expect(getTimeline).toHaveBeenCalledTimes(1);

    await scrollToEnd();

    expect(await screen.findByRole("button", { name: t("timeline.action.openDetail", { title: harbor.title, action: t("timeline.action.episodeRange", { season: `${t("media.seasons.number", { number: 1 })} `, first: 1, last: 2 }) }) })).toBeInTheDocument();
    expect(vi.mocked(getTimeline).mock.calls.map(([cursor]) => cursor)).toEqual(["", "after-watch-2"]);
    expect(screen.getAllByRole("region", { name: /2026/ })).toHaveLength(1);
    expect(screen.getByText([t("timeline.monthSummary.activities", { count: 2 }), t("timeline.monthSummary.works", { count: 1 }), t("timeline.monthSummary.episodes", { count: 2 })].join(" · "))).toBeInTheDocument();
  });

  test("다른 기기가 옮긴 활동이 다음 페이지에 또 옴 → 처음 받은 달에 한 번만", async () => {
    const scrollToEnd = endInView(false);
    const movedNote = { ...note, occurred_on: "2026-09-01", occurred_at: "2026-09-01T13:00:00Z" };
    const septemberWatch = { ...watch(1), id: "episode-9", activity_key: "episode:30:september", occurred_on: "2026-09-01", occurred_at: "2026-09-01T12:00:00Z" };
    vi.mocked(getTimeline)
      .mockResolvedValueOnce({ items: [harbor], records: [note], months: [...month(1, 0), { month: "2026-09", activity_count: 1, work_count: 1, episode_count: 1 }], next_cursor: "after-note" })
      .mockResolvedValueOnce({ items: [harbor], records: [movedNote, septemberWatch], months: null, next_cursor: null });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TimelineScreen onOpenWork={onOpenWork} preferences={defaultPreferences} />
      </QueryClientProvider>
    );
    const noteRow = t("timeline.action.openDetail", { title: harbor.title, action: ko.tracking.event.notes });
    await screen.findByRole("button", { name: noteRow });

    await scrollToEnd();

    const september = await screen.findByRole("region", { name: /9월/ });
    await within(september).findByRole("button", { name: t("timeline.action.openDetail", { title: harbor.title, action: t("timeline.action.episodeNumbers", { season: `${t("media.seasons.number", { number: 1 })} `, numbers: 1 }) }) });
    expect(within(screen.getByRole("region", { name: /10월/ })).getByRole("button", { name: noteRow })).toBeInTheDocument();
    expect(within(september).queryByRole("button", { name: noteRow })).toBeNull();
    expect(screen.getAllByRole("button", { name: noteRow })).toHaveLength(1);
  });

  test("빈 타임라인을 다시 받다 실패 → 다시 시도 표시", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.mocked(getTimeline)
      .mockResolvedValueOnce({ items: [], records: [], months: [], next_cursor: null })
      .mockRejectedValueOnce(new Error("기록 서버 응답 없음"));
    render(
      <QueryClientProvider client={client}>
        <TimelineScreen onOpenWork={onOpenWork} preferences={defaultPreferences} />
      </QueryClientProvider>
    );
    await screen.findByText(ko.timeline.screen.empty);

    await act(() => client.invalidateQueries({ queryKey: queryKeys.timeline }));

    expect(await screen.findByRole("button", { name: ko.app.retry })).toBeInTheDocument();
  });
});

