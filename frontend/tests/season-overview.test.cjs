const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const { seasonOverview } = loadSource('src/features/detail/seasonOverview.ts', {}, { '../../lib/mediaDefinitions': loadSource('src/lib/mediaDefinitions.ts') });
const fixture = JSON.parse(require('node:fs').readFileSync(require.resolve('../../backend/apps/media/catalog_contributors.fixture.json'), 'utf8'));

test('season details clear series-only facts and use the selected season consistently', () => {
  const contributors = fixture.find((item) => item.provider === 'tmdb' && item.media_type === 'tv').expected;
  const base = { catalog: { contributors, screen: { received: ['runtime', 'original_language'], runtime: { minutes: 50, scope: 'episode', basis: 'reported' }, original_language: 'ko' } }, release_date: '2020-01-01', season_year: 2020, average_score: 90 };
  const overview = seasonOverview('Series', '/series.jpg', base, 2, { title: 'Season Two', release_date: '2026-01-01', item_count: 8, average_score: 75 });
  const averaged = seasonOverview('Series', '/series.jpg', base, 2, { runtime: { minutes: 47, scope: 'episode', basis: 'average' } });
  assert.equal(averaged.metadata.catalog.screen.runtime.minutes, 47);
  assert.equal(overview.year, 2026);
  assert.equal(overview.total, 8);
  assert.equal(overview.metadata.average_score, 75);
  assert.equal(overview.metadata.catalog.contributors.people.items.length, 0);
  assert.equal(overview.metadata.catalog.contributors.companies.availability, 'unavailable');
  assert.equal(overview.metadata.catalog.screen.original_language, null);
  assert.equal(overview.metadata.catalog.screen.runtime, null);
  assert.equal(overview.metadata.season_year, null);
  assert.equal(base.catalog.contributors.people.items[0].person.name, 'Show Creator');
  const missing = seasonOverview('Series', '/series.jpg', base, 2);
  assert.equal(missing.metadata.release_date, '');
  assert.equal(missing.metadata.average_score, null);
  assert.equal(missing.posterUrl, '/series.jpg');
});
