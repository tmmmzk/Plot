import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";

import { queryKeys } from "../src/lib/queryKeys";
import { applyEpisodeWatchChange, applyItemChange, applyTrackingChange, invalidateTrackingQueries, refetchLibraryRows } from "../src/lib/trackingCache";
import type { EpisodeWatch, LibraryRecord, TrackingChange, TrackingRecord } from "../src/types/library";
import { libraryRecord, mediaItem, trackingRecord } from "./factories";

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
