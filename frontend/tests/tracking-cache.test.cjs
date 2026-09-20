const { test } = require('node:test');
const assert = require('node:assert/strict');
const { QueryClient, QueryObserver, MutationObserver } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');
const queryKeysModule = loadSource('src/lib/queryKeys.ts');
const { invalidateTrackingQueries, removeTrackingEntries } = loadSource(
  'src/lib/trackingCache.ts',
  {},
  { './queryKeys': queryKeysModule },
);

test('tracking updates invalidate episode and derived data without invalidating other media', async () => {
  const client = new QueryClient();
  const keys = [['library'], ['library', 1], ['media-trackings', 10], ['media-events', 10], ['episode-watches', 10, 1], ['stats-activity'], ['release-calendar']];
  for (const key of [...keys, ['episode-watches', 20, 1]]) client.setQueryData(key, []);
  await invalidateTrackingQueries(client, 10);
  for (const key of keys) assert.equal(client.getQueryState(key).isInvalidated, true, JSON.stringify(key));
  assert.equal(client.getQueryState(['episode-watches', 20, 1]).isInvalidated, false);
  client.clear();
});

test('cascaded deletion removes parent and season from list, detail and tracking caches', () => {
  const client = new QueryClient();
  const entries = [{ id: 1 }, { id: 2 }, { id: 3 }];
  client.setQueryData(['library'], entries);
  client.setQueryData(['media-trackings', 10], entries);
  for (const entry of entries) client.setQueryData(['library', entry.id], entry);
  removeTrackingEntries(client, 10, [1, 2]);
  assert.deepEqual(client.getQueryData(['library']), [{ id: 3 }]);
  assert.deepEqual(client.getQueryData(['media-trackings', 10]), [{ id: 3 }]);
  assert.equal(client.getQueryData(['library', 1]), undefined);
  assert.equal(client.getQueryData(['library', 2]), undefined);
  assert.deepEqual(client.getQueryData(['library', 3]), { id: 3 });
  client.clear();
});

test('a saved tracking refreshes active list, detail and statistics from the server', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  t.after(() => client.clear());
  let serverProgress = 1;
  const projections = [
    { key: ['library'], read: () => [{ id: 1, progress: serverProgress }] },
    { key: ['library', 1], read: () => ({ id: 1, progress: serverProgress }) },
    { key: ['stats-activity'], read: () => ({ total: serverProgress }) },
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
