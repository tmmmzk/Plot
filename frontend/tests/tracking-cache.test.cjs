const { test } = require('node:test');
const assert = require('node:assert/strict');
const { QueryClient, QueryObserver, MutationObserver } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');
const queryKeysModule = loadSource('src/lib/queryKeys.ts');
const { applyEpisodeWatchChange, applyItemChange, applyTrackingChange, invalidateTrackingQueries, refetchLibraryRows } = loadSource(
  'src/lib/trackingCache.ts',
  {},
  { './queryKeys': queryKeysModule },
);

test('changes without records invalidate the work, the library and derived data but no other media', async () => {
  const client = new QueryClient();
  const keys = [['library'], ['media-trackings', 10], ['media-events', 10], ['episode-watches', 10, 1], ['stats', 'activity'], ['stats', 'summary'], ['release-events']];
  for (const key of [...keys, ['episode-watches', 20, 1], ['media-item', 10]]) client.setQueryData(key, []);
  await invalidateTrackingQueries(client, 10);
  for (const key of keys) assert.equal(client.getQueryState(key).isInvalidated, true, JSON.stringify(key));
  assert.equal(client.getQueryState(['episode-watches', 20, 1]).isInvalidated, false);
  // The open work is not under the library's key, so refreshing the list leaves it alone.
  assert.equal(client.getQueryState(['media-item', 10]).isInvalidated, false);
  client.clear();
});

test('a record change swaps in the records and library rows of its work in place, including deletions', async () => {
  const client = new QueryClient();
  const rows = [{ id: 1, item: { id: 9 } }, { id: 2, item: { id: 10 } }, { id: 3, item: { id: 10 } }, { id: 4, item: { id: 11 } }];
  client.setQueryData(['library'], rows);
  client.setQueryData(['media-trackings', 10], [{ id: 2 }, { id: 3 }]);
  await applyTrackingChange(client, { media_id: 10, entry_id: null, trackings: [{ id: 3 }], library: [{ id: 3, item: { id: 10 }, progress: 4 }], synced_season_count: 0 });
  assert.deepEqual(client.getQueryData(['library']), [{ id: 1, item: { id: 9 } }, { id: 3, item: { id: 10 }, progress: 4 }, { id: 4, item: { id: 11 } }]);
  assert.deepEqual(client.getQueryData(['media-trackings', 10]), [{ id: 3 }]);
  assert.equal(client.getQueryState(['library']).isInvalidated, false);
  // A new work's rows join the end.
  await applyTrackingChange(client, { media_id: 12, entry_id: 5, trackings: [{ id: 5 }], library: [{ id: 5, item: { id: 12 } }], synced_season_count: 0 });
  assert.deepEqual(client.getQueryData(['library']).map((row) => row.id), [1, 3, 4, 5]);
  client.clear();
});

test('a change before the library list has loaded fetches the list instead of dropping its rows', async () => {
  const client = new QueryClient();
  // A list that failed or is still loading has no rows to swap; the work just added must still reach it.
  client.getQueryCache().build(client, { queryKey: ['library'] });
  client.setQueryData(['library-structures'], []);
  await applyTrackingChange(client, { media_id: 12, entry_id: 5, trackings: [{ id: 5 }], library: [{ id: 5, item: { id: 12 } }], synced_season_count: 0 });
  assert.equal(client.getQueryState(['library']).isInvalidated, true);
  assert.equal(client.getQueryData(['library']), undefined);
  assert.equal(client.getQueryState(['library-structures']).isInvalidated, false);
  client.clear();
});

test('rows fetched again for one work replace only that work\'s rows', async () => {
  const client = new QueryClient();
  client.setQueryData(['library'], [{ id: 1, item: { id: 9 } }, { id: 2, item: { id: 10 }, title: 'old' }, { id: 3, item: { id: 11 } }]);
  await refetchLibraryRows(client, 10, async () => [{ id: 2, item: { id: 10 }, title: 'new' }]);
  assert.deepEqual(client.getQueryData(['library']), [{ id: 1, item: { id: 9 } }, { id: 2, item: { id: 10 }, title: 'new' }, { id: 3, item: { id: 11 } }]);
  assert.equal(client.getQueryState(['library']).isInvalidated, false);
  client.clear();
});

test('rows that arrive after a save already updated the list do not put older rows back', async () => {
  const client = new QueryClient();
  client.setQueryData(['library'], [{ id: 2, item: { id: 10 }, progress: 3 }]);
  let answer;
  const pending = refetchLibraryRows(client, 10, () => new Promise((resolve) => { answer = resolve; }));
  // A progress +1 lands while the rows are on the way.
  await applyTrackingChange(client, { media_id: 10, entry_id: 2, trackings: [], library: [{ id: 2, item: { id: 10 }, progress: 4 }], synced_season_count: 0 });
  answer([{ id: 2, item: { id: 10 }, progress: 3 }]);
  await pending;
  assert.deepEqual(client.getQueryData(['library']), [{ id: 2, item: { id: 10 }, progress: 4 }]);
  // The list is fetched whole instead, so whatever else changed still arrives.
  assert.equal(client.getQueryState(['library']).isInvalidated, true);
  client.clear();
});

test('a work change replaces the work and its library rows', async () => {
  const client = new QueryClient();
  client.setQueryData(['library'], [{ id: 1, item: { id: 10 }, poster_url: 'old' }]);
  client.setQueryData(['stats', 'summary'], {});
  await applyItemChange(client, { item: { id: 10, title: 'Work' }, library: [{ id: 1, item: { id: 10 }, poster_url: 'new' }] });
  assert.deepEqual(client.getQueryData(['media-item', 10]), { id: 10, title: 'Work' });
  assert.deepEqual(client.getQueryData(['library']), [{ id: 1, item: { id: 10 }, poster_url: 'new' }]);
  // The stats count works by category, which a work change may set.
  assert.equal(client.getQueryState(['stats', 'summary']).isInvalidated, true);
  client.clear();
});

test('a change without records refreshes the active list, records and statistics from the server', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  t.after(() => client.clear());
  let serverProgress = 1;
  const projections = [
    { key: ['library'], read: () => [{ id: 1, progress: serverProgress }] },
    { key: ['media-trackings', 10], read: () => [{ id: 1, progress: serverProgress }] },
    { key: ['stats', 'activity'], read: () => ({ total: serverProgress }) },
    { key: ['stats', 'summary'], read: () => ({ work_count: serverProgress }) },
    { key: ['timeline'], read: () => [{ progress: serverProgress }] },
    { key: ['mediaList', 5], read: () => ({ items: [{ progress: serverProgress }] }) },
  ];
  const reads = new Map();
  for (const projection of projections) {
    client.setQueryData(projection.key, projection.read());
    const observer = new QueryObserver(client, {
      queryKey: projection.key,
      queryFn: async () => {
        reads.set(projection.key, (reads.get(projection.key) ?? 0) + 1);
        return projection.read();
      },
    });
    t.after(observer.subscribe(() => {}));
  }
  const mutation = new MutationObserver(client, {
    mutationFn: async (progress) => { serverProgress = progress; return { media_id: 10 }; },
    onSuccess: (saved) => invalidateTrackingQueries(client, saved.media_id),
  });
  await mutation.mutate(2);
  for (const projection of projections) {
    assert.deepEqual(client.getQueryData(projection.key), projection.read());
    assert.equal(reads.get(projection.key), 1, JSON.stringify(projection.key));
  }
});

test('an episode watch swaps in its work\'s records, rows and the season\'s watches, even ones the server filled in', async () => {
  const client = new QueryClient();
  const watch = (id, episode, watched_at) => ({ id, entry_id: 3, episode_number: episode, watched_at, watched_at_unknown: watched_at === null });
  client.setQueryData(['library'], [{ id: 2, item: { id: 10 }, progress: 1 }, { id: 4, item: { id: 11 } }]);
  client.setQueryData(['media-trackings', 10], [{ id: 2 }]);
  client.setQueryData(['episode-watches', 10, 1], [watch(1, 1, '2026-01-01T00:00:00Z')]);
  client.setQueryData(['media-events', 10], []);
  // Recording the finale completed the season, so the server filled in episode 2 without a date.
  const watches = [watch(3, 3, '2026-02-01T00:00:00Z'), watch(1, 1, '2026-01-01T00:00:00Z'), watch(2, 2, null)];
  const change = { media_id: 10, entry_id: 3, trackings: [{ id: 2 }, { id: 3 }], library: [{ id: 2, item: { id: 10 }, progress: 3 }], synced_season_count: 0, season_number: 1, watches };

  await applyEpisodeWatchChange(client, change);
  // The server's list, in its order, including the episode it filled in.
  assert.deepEqual(client.getQueryData(['episode-watches', 10, 1]).map((item) => item.episode_number), [3, 1, 2]);
  assert.deepEqual(client.getQueryData(['library']), [{ id: 2, item: { id: 10 }, progress: 3 }, { id: 4, item: { id: 11 } }]);
  assert.deepEqual(client.getQueryData(['media-trackings', 10]), [{ id: 2 }, { id: 3 }]);
  assert.equal(client.getQueryState(['episode-watches', 10, 1]).isInvalidated, false);
  assert.equal(client.getQueryState(['library']).isInvalidated, false);
  assert.equal(client.getQueryState(['media-events', 10]).isInvalidated, true);
  client.clear();
});

test('fetches already on their way when a record is saved do not put back older records or rows, and run once more', async () => {
  const client = new QueryClient();
  const pending = [];
  const later = () => new Promise((resolve) => pending.push(resolve));
  client.setQueryData(['library'], [{ id: 2, item: { id: 10 }, progress: 1 }, { id: 4, item: { id: 11 }, progress: 1 }]);
  const library = client.fetchQuery({ queryKey: ['library'], queryFn: later, staleTime: 0 }).catch(() => undefined);
  const records = client.fetchQuery({ queryKey: ['media-trackings', 10], queryFn: later }).catch(() => undefined);
  await applyTrackingChange(client, { media_id: 10, entry_id: 2, trackings: [{ id: 2, progress: 2 }], library: [{ id: 2, item: { id: 10 }, progress: 2 }], synced_season_count: 0 });
  for (const resolve of pending) resolve([]);
  await Promise.all([library, records]);
  assert.deepEqual(client.getQueryData(['library']), [{ id: 2, item: { id: 10 }, progress: 2 }, { id: 4, item: { id: 11 }, progress: 1 }]);
  assert.deepEqual(client.getQueryData(['media-trackings', 10]), [{ id: 2, progress: 2 }]);
  // The cancelled list may have carried other works' news, so it is fetched again.
  assert.equal(client.getQueryState(['library']).isInvalidated, true);
  client.clear();
});

test('a watch list fetch already on its way when a watch is saved does not put back the older list', async () => {
  const client = new QueryClient();
  let answer;
  const older = new Promise((resolve) => { answer = resolve; });
  const fetching = client.fetchQuery({ queryKey: ['episode-watches', 10, 1], queryFn: () => older }).catch(() => undefined);
  const saved = [{ id: 5, entry_id: 3, episode_number: 1, watched_at: '2026-03-01T00:00:00Z', watched_at_unknown: false }];
  await applyEpisodeWatchChange(client, { media_id: 10, entry_id: 3, trackings: [], library: [], synced_season_count: 0, season_number: 1, watches: saved });
  answer([]);
  await fetching;
  assert.deepEqual(client.getQueryData(['episode-watches', 10, 1]), saved);
  client.clear();
});
