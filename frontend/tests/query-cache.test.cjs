const { test } = require('node:test');
const assert = require('node:assert/strict');
const { QueryClient, QueryObserver } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');
const { ACTIVE_MEDIA_CACHE_TTL_MS, MEDIA_GC_TIME_MS, STABLE_MEDIA_CACHE_TTL_MS, catalogCacheTtl } = loadSource('src/lib/cache.ts');

async function keptAfterClosing(gcTime) {
  const client = new QueryClient();
  const observer = new QueryObserver(client, { queryKey: ['media-item', 1], queryFn: async () => ({ id: 1 }), gcTime, staleTime: STABLE_MEDIA_CACHE_TTL_MS });
  const unsubscribe = observer.subscribe(() => {});
  await observer.refetch();
  unsubscribe();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const kept = client.getQueryData(['media-item', 1]) !== undefined;
  client.clear();
  return kept;
}

test('a work\'s details stay in memory after its screen closes, so coming back needs no request', async () => {
  assert.equal(await keptAfterClosing(MEDIA_GC_TIME_MS), true);
  // A timer past its limit fires at once: a 30-day gcTime dropped the details the moment the screen closed.
  assert.equal(await keptAfterClosing(STABLE_MEDIA_CACHE_TTL_MS), false);
});

test('a released game\'s facts are kept as long as a finished series\'', () => {
  const game = (code) => ({ game: { status: code ? { code, source_text: code } : null } });
  assert.equal(catalogCacheTtl(game('finished')), STABLE_MEDIA_CACHE_TTL_MS);
  assert.equal(catalogCacheTtl(game('cancelled')), STABLE_MEDIA_CACHE_TTL_MS);
  assert.equal(catalogCacheTtl(game(null)), ACTIVE_MEDIA_CACHE_TTL_MS);
});
