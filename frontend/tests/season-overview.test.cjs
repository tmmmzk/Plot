const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const { seasonOverview } = loadSource('src/features/detail/seasonOverview.ts', {}, { '../../lib/mediaDefinitions': loadSource('src/lib/mediaDefinitions.ts') });
const fixture = JSON.parse(require('node:fs').readFileSync(require.resolve('../../backend/apps/media/catalog_contributors.fixture.json'), 'utf8'));

test('season details clear series-only facts and use the selected season consistently', () => {
  const contributors = fixture.find((item) => item.provider === 'tmdb' && item.media_type === 'tv').expected;
  const base = {
    contributors,
    overview: { received: ['description', 'genres', 'rating'], description: 'Series synopsis', genres: ['드라마'], rating: { value: 9, scale: 10 }, source_material: null, backdrop_url: '/backdrop.jpg' },
    screen: {
      received: ['runtime', 'original_language', 'status', 'released_at'], runtime: { minutes: 50, scope: 'episode', basis: 'reported' }, original_language: 'ko',
      status: { code: 'ongoing', source_text: 'Returning Series' }, released_at: { value: '2020-01-01', precision: 'day', basis: 'reported' }
    }
  };
  const overview = seasonOverview('Series', '/series.jpg', base, 2, {
    title: 'Season Two', release_date: '2026-01-01', end_date: '2026-02-19', item_count: 8, average_score: 7.5, description: 'Season synopsis', media_status: 'FINISHED'
  });
  const averaged = seasonOverview('Series', '/series.jpg', base, 2, { runtime: { minutes: 47, scope: 'episode', basis: 'average' } });
  assert.equal(averaged.catalog.screen.runtime.minutes, 47);
  assert.equal(overview.title, 'Series · Season Two');
  assert.equal(overview.year, 2026);
  assert.equal(overview.total, 8);
  assert.equal(overview.catalog.overview.description, 'Season synopsis');
  assert.deepEqual([...overview.catalog.overview.genres], ['드라마']);
  assert.equal(overview.catalog.overview.backdrop_url, '/backdrop.jpg');
  assert.equal(overview.catalog.overview.rating.value, 7.5);
  assert.equal(overview.catalog.screen.status.code, 'finished');
  assert.equal(overview.catalog.screen.released_at.value, '2026-01-01');
  assert.equal(overview.catalog.screen.ended_at.precision, 'day');
  assert.equal(overview.catalog.screen.episode_count, 8);
  assert.equal(overview.catalog.contributors.people.items.length, 0);
  assert.equal(overview.catalog.contributors.companies.availability, 'unavailable');
  assert.equal(overview.catalog.screen.original_language, null);
  assert.equal(overview.catalog.screen.runtime, null);
  assert.equal(overview.catalog.screen.broadcast_season, null);
  assert.equal(base.contributors.people.items[0].person.name, 'Show Creator');
  const missing = seasonOverview('Series', '/series.jpg', base, 2);
  assert.equal(missing.catalog.screen.released_at, null);
  assert.equal(missing.catalog.screen.status, null);
  assert.equal(missing.catalog.overview.description, null);
  assert.equal(missing.catalog.overview.rating, null);
  assert.equal(missing.posterUrl, '/series.jpg');
  // A status word no code covers keeps its wording.
  assert.deepEqual({ ...seasonOverview('Series', '', base, 2, { media_status: 'Unknown' }).catalog.screen.status }, { code: null, source_text: 'Unknown' });
});
