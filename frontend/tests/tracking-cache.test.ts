import { InfiniteQueryObserver, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";

import { libraryChangeCount } from "../src/lib/libraryChanges";
import { queryKeys } from "../src/lib/queryKeys";
import { applyEpisodeWatchChange, applyItemChange, applyTrackingChange, invalidateTrackingQueries, refetchLibraryRows } from "../src/lib/trackingCache";
import type { EpisodeWatch, LibraryRecord, TrackingChange, TrackingRecord } from "../src/types/library";
import { libraryRecord, mediaItem, trackingRecord, workScope } from "./factories";

let client: QueryClient;
afterEach(() => client?.clear());
function cache() {
  client = new QueryClient();
  return client;
}

// A library row of work `mediaId` at the given progress.
const row = (id: number, mediaId: number, progress = 0) => libraryRecord({ id, item: { id: mediaId }, progress: { value: progress, total: null, unit: "episode" } });
const record = (id: number, progress = 0) => trackingRecord({ id, progress: { value: progress, total: null, unit: "episode" } });
const change = (media_id: number, trackings: TrackingRecord[], library: LibraryRecord[]): TrackingChange =>
  ({ media_id, entry_id: library[0]?.id ?? null, trackings, library, synced_season_count: 0 });
const library = () => client.getQueryData<LibraryRecord[]>(queryKeys.library.all);
const ids = (rows?: { id: number }[]) => rows?.map((item) => item.id);
const invalidated = (key: QueryKey) => client.getQueryState(key)?.isInvalidated;
// A fetch that waits until the test answers it.
function later<T>() {
  let answer!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { answer = resolve; });
  return { promise, answer };
}

describe("기록 변경 반영", () => {
  test("기록 변경 → 그 작품의 줄만 교체, 사라진 줄은 빠짐", async () => {
    cache().setQueryData(queryKeys.library.all, [row(1, 9), row(2, 10), row(3, 10), row(4, 11)]);
    await applyTrackingChange(client, change(10, [record(3)], [row(3, 10, 4)]));
    expect(library()).toEqual([row(1, 9), row(3, 10, 4), row(4, 11)]);
  });

  test("기록 변경 → 기록 목록 교체, 라이브러리는 다시 받지 않음", async () => {
    cache().setQueryData(queryKeys.library.all, [row(2, 10)]);
    client.setQueryData(queryKeys.library.trackings(10), [record(2), record(3)]);
    await applyTrackingChange(client, change(10, [record(3)], [row(3, 10)]));
    expect(ids(client.getQueryData(queryKeys.library.trackings(10)))).toEqual([3]);
    expect(invalidated(queryKeys.library.all)).toBe(false);
  });

  test("새 작품 → 줄은 끝에 추가", async () => {
    cache().setQueryData(queryKeys.library.all, [row(1, 9), row(4, 11)]);
    await applyTrackingChange(client, change(12, [record(5)], [row(5, 12)]));
    expect(ids(library())).toEqual([1, 4, 5]);
  });

  test("목록을 받기 전 변경 → 목록 다시 받기, 구조 캐시는 그대로", async () => {
    // A list that failed or is still loading has no rows to swap; the work just added must still reach it.
    cache().getQueryCache().build(client, { queryKey: queryKeys.library.all });
    client.setQueryData(queryKeys.library.structuresForMedia(12), null);
    await applyTrackingChange(client, change(12, [record(5)], [row(5, 12)]));
    expect(library()).toBeUndefined();
    expect(invalidated(queryKeys.library.all)).toBe(true);
    expect(invalidated(queryKeys.library.structuresForMedia(12))).toBe(false);
  });

  test("처음 목록을 받는 중 변경 → 오던 목록을 끊고 다시 받아, 변경 전 목록을 새것으로 두지 않음", async () => {
    // The app reads the list beside the first screen, so a quick step on the home can come before it arrives.
    cache();
    const before = later<LibraryRecord[]>();
    const queryFn = vi.fn().mockReturnValueOnce(before.promise).mockResolvedValue([row(2, 10, 2)]);
    const unsubscribe = new QueryObserver(client, { queryKey: queryKeys.library.all, queryFn }).subscribe(() => {});
    await applyTrackingChange(client, change(10, [record(2, 2)], [row(2, 10, 2)]));
    before.answer([row(2, 10, 1)]);
    await vi.waitFor(() => expect(library()).toEqual([row(2, 10, 2)]));
    expect(queryFn).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  test("저장 중 오던 목록/기록 → 옛 값으로 덮지 않고 목록 다시 받기", async () => {
    cache().setQueryData(queryKeys.library.all, [row(2, 10, 1), row(4, 11, 1)]);
    const listFetch = later<LibraryRecord[]>(), recordsFetch = later<TrackingRecord[]>();
    const fetching = Promise.all([
      client.fetchQuery({ queryKey: queryKeys.library.all, queryFn: () => listFetch.promise, staleTime: 0 }).catch(() => undefined),
      client.fetchQuery({ queryKey: queryKeys.library.trackings(10), queryFn: () => recordsFetch.promise }).catch(() => undefined)
    ]);
    await applyTrackingChange(client, change(10, [record(2, 2)], [row(2, 10, 2)]));
    listFetch.answer([]);
    recordsFetch.answer([]);
    await fetching;
    expect(library()).toEqual([row(2, 10, 2), row(4, 11, 1)]);
    expect(client.getQueryData(queryKeys.library.trackings(10))).toEqual([record(2, 2)]);
    // The cancelled list may have carried other works' news, so it is fetched again.
    expect(invalidated(queryKeys.library.all)).toBe(true);
  });
});

describe("받아 둔 라이브러리 페이지", () => {
  const view = { category: "anime", sort: "recent", grouping: "status", duplicates: "latest", locale: "ko-KR", query: "" } as const;
  const pages = (...items: LibraryRecord[][]) => ({ pages: items.map((page, index) => ({ items: page, next_offset: index + 1 })), pageParams: items.map((_, index) => index) });
  const loaded = () => client.getQueryData<ReturnType<typeof pages>>(queryKeys.library.page(view))?.pages.map((page) => page.items);

  test("모든 회차 보기에서 기록 변경 → 그 기록 줄만 교체, 지운 기록은 빠지고 페이지와 개수는 다시 받기", async () => {
    const all = { ...view, duplicates: "all" } as const;
    cache().setQueryData(queryKeys.library.all, []);
    client.setQueryData(queryKeys.library.page(all), pages([row(1, 9), row(2, 10)], [row(3, 10), row(4, 11)]));
    client.setQueryData(queryKeys.library.counts, {});
    // Record 2 was deleted; record 3 moved on; a new record 5 waits for the server's order.
    await applyTrackingChange(client, change(10, [record(3), record(5)], [row(3, 10, 4), row(5, 10)]));
    expect(client.getQueryData<ReturnType<typeof pages>>(queryKeys.library.page(all))?.pages.map((page) => page.items))
      .toEqual([[row(1, 9)], [row(3, 10, 4), row(4, 11)]]);
    expect(invalidated(queryKeys.library.page(all))).toBe(true);
    expect(invalidated(queryKeys.library.counts)).toBe(true);
  });

  test("최신 회차 보기에서 회차를 지우거나 더함 → 카드는 그 자리에서 남은 최신 회차로", async () => {
    const playthrough = (id: number, number: number) => libraryRecord({ id, item: { id: 10 }, scope: workScope({ playthrough: number }) });
    cache().setQueryData(queryKeys.library.all, []);
    client.setQueryData(queryKeys.library.page(view), pages([row(1, 9), playthrough(3, 2), row(4, 11)]));
    // The second playthrough is deleted: the first, which the page never held, is the card now.
    await applyTrackingChange(client, change(10, [], [playthrough(2, 1)]));
    expect(loaded()).toEqual([[row(1, 9), playthrough(2, 1), row(4, 11)]]);
    // A third is added and takes its place.
    await applyTrackingChange(client, change(10, [], [playthrough(2, 1), playthrough(5, 3)]));
    expect(loaded()).toEqual([[row(1, 9), playthrough(5, 3), row(4, 11)]]);
    // The work's last record is deleted: its card leaves.
    await applyTrackingChange(client, change(10, [], []));
    expect(loaded()).toEqual([[row(1, 9), row(4, 11)]]);
  });

  test("시즌 없던 TV 작품에 첫 시즌을 더함 → 시즌을 묶게 된 시리즈 행은 카드로 남지 않음", async () => {
    const all = { ...view, duplicates: "all" } as const;
    const series = libraryRecord({ id: 3, item: { id: 10, media_type: "tv" } });
    const grouping = libraryRecord({ id: 3, item: { id: 10, media_type: "tv" }, scope: workScope({ kind: "season_group" }) });
    const season = libraryRecord({ id: 6, item: { id: 10, media_type: "tv" }, scope: workScope({ kind: "season", season_number: 1, parent_id: 3 }) });
    cache().setQueryData(queryKeys.library.all, []);
    for (const key of [view, all]) client.setQueryData(queryKeys.library.page(key), pages([row(1, 9), series]));
    await applyTrackingChange(client, change(10, [], [grouping, season]));
    for (const key of [view, all]) {
      expect(client.getQueryData<ReturnType<typeof pages>>(queryKeys.library.page(key))?.pages.map((page) => page.items)).toEqual([[row(1, 9)]]);
    }
  });

  test("저장 중 오던 다음 페이지 → 끊고 처음부터 다시 받아, 옛 순서의 페이지가 붙지 않음", async () => {
    cache().setQueryData(queryKeys.library.all, []);
    let order = [1, 2, 3, 4];
    const requests: number[] = [];
    const nextPage = later<void>();
    const observer = new InfiniteQueryObserver(client, {
      queryKey: queryKeys.library.page(view),
      queryFn: async ({ pageParam }: { pageParam: number }) => {
        requests.push(pageParam);
        const ids = order.slice(pageParam, pageParam + 2);
        if (pageParam === 2) await nextPage.promise;
        return { items: ids.map((id) => row(id, 10 + id)), next_offset: pageParam + 2 < order.length ? pageParam + 2 : null };
      },
      initialPageParam: 0,
      getNextPageParam: (page: { next_offset: number | null }) => page.next_offset ?? undefined
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(observer.getCurrentResult().data?.pages).toHaveLength(1));
    const appending = observer.fetchNextPage();

    // Card 4 is changed and goes to the front while the second page, cut from the old order, is on its way.
    order = [4, 1, 2, 3];
    await applyTrackingChange(client, change(14, [record(4, 5)], [row(4, 14, 5)]));
    nextPage.answer();
    await appending;
    await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));

    expect(requests).toEqual([0, 2, 0]);
    expect(loaded()).toEqual([[row(4, 14), row(1, 11)]]);
    unsubscribe();
  });
});

test("가져오기처럼 기록 없는 변경 중 처음 오던 개수 → 옛 개수를 새것으로 두지 않음", async () => {
  cache();
  const counts = later<Record<string, unknown>>();
  const fetching = client.fetchQuery({ queryKey: queryKeys.library.counts, queryFn: () => counts.promise }).catch(() => undefined);
  await invalidateTrackingQueries(client);
  counts.answer({ anime: { cards: 1, records: 1 } });
  await fetching;
  expect(client.getQueryData(queryKeys.library.counts)).toBeUndefined();
});

test("가져오기처럼 기록 없는 변경 → 상세와 시즌 주소의 답도 다시 받기", async () => {
  cache().setQueryData(queryKeys.library.address({ category: "book", slug: "dawn", season: false }), row(2, 10));
  await invalidateTrackingQueries(client);
  expect(invalidated(queryKeys.library.address({ category: "book", slug: "dawn", season: false }))).toBe(true);
});

test("처음 주소 답을 받는 중 변경 → 오던 답을 끊고 다시 받아, 변경 전 답을 새것으로 두지 않음", async () => {
  cache();
  const key = queryKeys.library.address({ category: "anime", slug: "night-ferry", season: false });
  const before = later<LibraryRecord>();
  const queryFn = vi.fn().mockReturnValueOnce(before.promise).mockResolvedValue(row(3, 10, 2));
  const unsubscribe = new QueryObserver(client, { queryKey: key, queryFn }).subscribe(() => {});
  await applyTrackingChange(client, change(10, [record(3, 2)], [row(3, 10, 2)]));
  before.answer(row(3, 10, 1));
  await vi.waitFor(() => expect(client.getQueryData(key)).toEqual(row(3, 10, 2)));
  unsubscribe();
});

test("작품을 지움 → 화면에 없는 그 작품의 주소 답은 버리고, 다른 작품의 답은 남김", async () => {
  // Going back to the deleted work's season must not draw it while the address is asked again.
  const season = queryKeys.library.address({ category: "tv", slug: "harbor", season: true });
  const other = queryKeys.library.address({ category: "movie", slug: "dawn", season: false });
  cache().setQueryData(season, row(2, 10));
  client.setQueryData(other, row(5, 11));
  await applyTrackingChange(client, change(10, [], []));
  expect(client.getQueryData(season)).toBeUndefined();
  expect(client.getQueryData(other)).toEqual(row(5, 11));
});

test("작품을 더하거나 지움 → 변경 횟수가 늘고 제공처 작품의 답과 검색 결과 다시 받기, 지운 작품의 화면에 없는 답은 버림", async () => {
  const lookup = queryKeys.library.lookup("tmdb", "10", "movie");
  const search = queryKeys.search.numbered("ferry", "", {}, 1);
  cache().setQueryData(lookup, { record: null, asked: 0 });
  client.setQueryData(search, { results: [], problems: [], pagination: { page: 1, total_pages: 1, has_next: false } });
  await applyTrackingChange(client, change(10, [record(3)], [row(3, 10)]));
  expect(libraryChangeCount(client)).toBe(1);
  expect(invalidated(lookup)).toBe(true);
  expect(invalidated(search)).toBe(true);

  client.setQueryData(lookup, { record: row(3, 10), asked: 1 });
  await applyTrackingChange(client, change(10, [], []));
  expect(client.getQueryData(lookup)).toBeUndefined();
});

test("처음 검색 결과를 받는 중 변경 → 오던 결과를 끊고 다시 받아, 변경 전 결과를 새것으로 두지 않음", async () => {
  cache();
  const key = queryKeys.search.numbered("ferry", "", {}, 1);
  const page = (owned: boolean) => ({ results: [], problems: [], pagination: { page: 1, total_pages: owned ? 2 : 1, has_next: false } });
  const before = later<ReturnType<typeof page>>();
  const queryFn = vi.fn().mockReturnValueOnce(before.promise).mockResolvedValue(page(true));
  const unsubscribe = new QueryObserver(client, { queryKey: key, queryFn }).subscribe(() => {});
  await applyTrackingChange(client, change(10, [record(3)], [row(3, 10)]));
  before.answer(page(false));
  await vi.waitFor(() => expect(client.getQueryData(key)).toEqual(page(true)));
  unsubscribe();
});

test("기록 변경 → 상세와 시즌 주소의 답 다시 받기", async () => {
  // A changed category moves the work to another address; a deleted record leaves its address to another one.
  cache().setQueryData(queryKeys.library.address({ category: "anime", slug: "night-ferry", season: false }), row(2, 10));
  await applyTrackingChange(client, change(10, [record(3)], [row(3, 10)]));
  expect(invalidated(queryKeys.library.address({ category: "anime", slug: "night-ferry", season: false }))).toBe(true);
});

describe("받아 둔 홈 섹션", () => {
  const key = queryKeys.library.home([{ key: "in_progress", limit: 12 }, { key: "recent", limit: 12 }]);
  const home = () => client.getQueryData<{ key: string; items: LibraryRecord[] }[]>(key);

  test("기록 변경 → 그 작품 카드만 그 자리에서 교체, 기록이 다 지워지면 빠지고 홈은 다시 받기", async () => {
    cache().setQueryData(queryKeys.library.all, []);
    client.setQueryData(key, [
      { key: "in_progress", items: [row(1, 9), row(2, 10, 3), row(4, 11)] },
      { key: "recent", items: [row(2, 10, 3)] }
    ]);
    // A quick progress step: the card shows the new count before the home is read again.
    await applyTrackingChange(client, change(10, [record(2)], [row(2, 10, 4)]));
    expect(home()).toEqual([
      { key: "in_progress", items: [row(1, 9), row(2, 10, 4), row(4, 11)] },
      { key: "recent", items: [row(2, 10, 4)] }
    ]);
    expect(invalidated(key)).toBe(true);
    await applyTrackingChange(client, change(10, [], []));
    expect(home()?.map((section) => section.items)).toEqual([[row(1, 9), row(4, 11)], []]);
  });
});

describe("한 작품의 줄 다시 받기", () => {
  test("다시 받은 줄 → 그 작품 줄만 교체", async () => {
    cache().setQueryData(queryKeys.library.all, [row(1, 9), row(2, 10, 1), row(3, 11)]);
    await refetchLibraryRows(client, 10, async () => [row(2, 10, 5)]);
    expect(library()).toEqual([row(1, 9), row(2, 10, 5), row(3, 11)]);
    expect(invalidated(queryKeys.library.all)).toBe(false);
  });

  test("저장 뒤 늦게 온 줄 → 새 값 유지하고 목록 다시 받기", async () => {
    cache().setQueryData(queryKeys.library.all, [row(2, 10, 3)]);
    const rows = later<LibraryRecord[]>();
    const pending = refetchLibraryRows(client, 10, () => rows.promise);
    // A progress +1 lands while the rows are on the way.
    await applyTrackingChange(client, change(10, [], [row(2, 10, 4)]));
    rows.answer([row(2, 10, 3)]);
    await pending;
    expect(library()).toEqual([row(2, 10, 4)]);
    expect(invalidated(queryKeys.library.all)).toBe(true);
  });
});

test("작품 변경 → 작품과 줄 교체, 카테고리별 통계 다시 받기", async () => {
  cache().setQueryData(queryKeys.library.all, [row(1, 10)]);
  client.setQueryData(queryKeys.stats.summary, {});
  const work = mediaItem({ id: 10, title: "바뀐 작품" });
  const changedRow = libraryRecord({ id: 1, item: { id: 10, title: "바뀐 작품" } });
  await applyItemChange(client, { item: work, library: [changedRow] });
  expect(client.getQueryData(queryKeys.library.item(10))).toEqual(work);
  expect(library()).toEqual([changedRow]);
  expect(invalidated(queryKeys.stats.summary)).toBe(true);
});

describe("기록 없는 변경", () => {
  test.each([
    ["라이브러리", queryKeys.library.all], ["기록", queryKeys.library.trackings(10)], ["활동", queryKeys.library.events(10)],
    ["회차 시청", queryKeys.library.episodeWatches(10, 1)], ["활동 통계", queryKeys.stats.activity], ["요약 통계", queryKeys.stats.summary],
    ["타임라인", queryKeys.timeline], ["리스트", queryKeys.lists.detail(5)], ["공개 일정", queryKeys.releaseEvents.all]
  ])("%s → 다시 받기", async (_, key) => {
    cache().setQueryData(key, []);
    await invalidateTrackingQueries(client, 10);
    expect(invalidated(key)).toBe(true);
  });

  // An import or a reset says nothing of what changed, so whatever a screen shows comes again from the server.
  test.each([
    ["라이브러리", queryKeys.library.all], ["기록", queryKeys.library.trackings(10)], ["활동 통계", queryKeys.stats.activity],
    ["요약 통계", queryKeys.stats.summary], ["타임라인", queryKeys.timeline], ["리스트", queryKeys.lists.detail(5)]
  ])("화면에 보이는 %s → 바로 서버 값으로 한 번 다시 받기", async (_, key) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    let server = "저장 전";
    const read = vi.fn(async () => server);
    client.setQueryData(key, server);
    const stop = new QueryObserver(client, { queryKey: key, queryFn: read }).subscribe(() => {});
    server = "저장 후";
    await invalidateTrackingQueries(client, 10);
    stop();
    expect(read).toHaveBeenCalledOnce();
    expect(client.getQueryData(key)).toBe("저장 후");
  });

  test.each([
    ["다른 작품의 회차 시청", queryKeys.library.episodeWatches(20, 1)],
    // The open work is not under the library's key, so refreshing the list leaves it alone.
    ["열린 작품", queryKeys.library.item(10)]
  ])("%s → 그대로", async (_, key) => {
    cache().setQueryData(key, []);
    await invalidateTrackingQueries(client, 10);
    expect(invalidated(key)).toBe(false);
  });
});

describe("회차 시청 반영", () => {
  const watch = (id: number, episode: number, watched_at: string | null): EpisodeWatch => ({
    id, entry_id: 3, episode_number: episode, season_number: 1, playthrough: 1, provider_episode_id: "", created_at: "",
    watched_at, watched_at_unknown: watched_at === null
  });
  // Recording the finale completed the season, so the server filled in episode 2 without a date.
  const watches = [watch(3, 3, "2026-02-01T00:00:00Z"), watch(1, 1, "2026-01-01T00:00:00Z"), watch(2, 2, null)];
  const finale = { ...change(10, [record(2), record(3)], [row(2, 10, 3)]), season_number: 1, watches };

  test("시청 목록 → 서버가 채운 회차까지 서버 순서대로", async () => {
    cache().setQueryData(queryKeys.library.episodeWatches(10, 1), [watch(1, 1, "2026-01-01T00:00:00Z")]);
    await applyEpisodeWatchChange(client, finale);
    expect(client.getQueryData<EpisodeWatch[]>(queryKeys.library.episodeWatches(10, 1))?.map((item) => item.episode_number)).toEqual([3, 1, 2]);
    expect(invalidated(queryKeys.library.episodeWatches(10, 1))).toBe(false);
  });

  test("줄/기록 → 교체, 활동 → 다시 받기", async () => {
    cache().setQueryData(queryKeys.library.all, [row(2, 10, 1), row(4, 11)]);
    client.setQueryData(queryKeys.library.trackings(10), [record(2)]);
    client.setQueryData(queryKeys.library.events(10), []);
    await applyEpisodeWatchChange(client, finale);
    expect(library()).toEqual([row(2, 10, 3), row(4, 11)]);
    expect(ids(client.getQueryData(queryKeys.library.trackings(10)))).toEqual([2, 3]);
    expect(invalidated(queryKeys.library.all)).toBe(false);
    expect(invalidated(queryKeys.library.events(10))).toBe(true);
  });

  test("저장 중 오던 시청 목록 → 옛 목록으로 덮지 않음", async () => {
    cache();
    const older = later<EpisodeWatch[]>();
    const fetching = client.fetchQuery({ queryKey: queryKeys.library.episodeWatches(10, 1), queryFn: () => older.promise }).catch(() => undefined);
    const saved = [watch(5, 1, "2026-03-01T00:00:00Z")];
    await applyEpisodeWatchChange(client, { ...change(10, [], []), season_number: 1, watches: saved });
    older.answer([]);
    await fetching;
    expect(client.getQueryData(queryKeys.library.episodeWatches(10, 1))).toEqual(saved);
  });
});
