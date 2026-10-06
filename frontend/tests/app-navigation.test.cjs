const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

const format = loadSource('src/lib/format.ts');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const routing = loadSource('src/app/routing.ts', {}, { react: require('react'), '../lib/mediaDefinitions': definitions });
const selectors = loadSource('src/lib/librarySelectors.ts', {}, { './format': format, './mediaDefinitions': definitions });
const { buildAppLibraryModel } = loadSource('src/app/libraryModel.ts', {}, {
  '../lib/librarySelectors': selectors
});
const { appRedirect, detailTarget, findDetailEntry } = loadSource('src/app/appNavigation.ts', {}, {
  './routing': routing
});
const { findCatalogEntry } = selectors;
const plain = value => JSON.parse(JSON.stringify(value));

// A library row for a scenario: the record's scope and the work it belongs to.
function entry(overrides) {
  const mediaType = overrides.media_type ?? 'movie';
  return {
    id: overrides.id,
    status: overrides.status ?? 'planned',
    scope: {
      kind: overrides.season_number == null ? 'work' : 'season',
      playthrough: overrides.playthrough ?? 1,
      season_number: overrides.season_number ?? null,
      parent_id: overrides.parent_entry_id ?? null,
      season: null,
      summary: null,
    },
    updated_at: overrides.updated_at ?? '2026-01-01T00:00:00Z',
    item: {
      id: overrides.media_id ?? overrides.id,
      slug: overrides.slug ?? `entry-${overrides.media_id ?? overrides.id}`,
      title: overrides.title ?? `Entry ${overrides.id}`,
      media_type: mediaType,
      classification: overrides.classification ?? { automatic: mediaType, override: null, effective: mediaType },
      source: { provider: overrides.provider ?? 'tmdb', id: overrides.provider_id ?? String(overrides.id), url: '' },
    },
  };
}

test('app library model keeps screen-specific entry sets consistent', () => {
  const entries = [
    entry({ id: 1, media_id: 100, playthrough: 1 }),
    entry({ id: 2, media_id: 100, playthrough: 2 }),
    entry({ id: 10, media_type: 'tv' }),
    entry({ id: 11, media_type: 'tv', media_id: 10, season_number: 1, parent_entry_id: 10 }),
    entry({ id: 20, media_type: 'tv' })
  ];
  const model = buildAppLibraryModel(entries);

  assert.deepEqual(model.parentEntries.map(({ id }) => id), [1, 2, 10, 20]);
  assert.deepEqual(model.seasonEntries.map(({ id }) => id), [11]);
  assert.deepEqual(plain(model.library.map(({ id }) => id)), [2, 10, 20]);
  assert.deepEqual(model.statsEntries.map(({ id }) => id), [1, 2, 11, 20]);
  assert.equal(model.counts.movie, 1);
  assert.equal(model.counts.tv, 2);
});

test('TV를 애니로 지정해도 시즌은 TV 식별을 유지하고 통계에서 부모를 중복 집계하지 않는다', () => {
  const classification = { automatic: 'tv', override: 'anime', effective: 'anime' };
  const parent = entry({ id: 10, media_type: 'tv', classification });
  const season = entry({ id: 11, media_type: 'tv', media_id: 10, season_number: 0, parent_entry_id: 10, classification });
  const model = buildAppLibraryModel([parent, season]);
  assert.equal(model.counts.anime, 1);
  assert.equal(model.counts.tv, 0);
  assert.deepEqual(model.statsEntries.map(({ id }) => id), [11]);
  assert.equal(model.statsEntries[0].item.media_type, 'tv');
  assert.deepEqual(plain(detailTarget(season.id, undefined, model.entriesById)), {
    kind: 'detail', mediaType: 'tv', slug: 'entry-10', season: '0'
  });
});

test('detail and catalog navigation use the same library identity rules', () => {
  const parent = entry({ id: 10, media_type: 'tv', slug: 'series' });
  const season = entry({ id: 11, media_type: 'tv', media_id: 10, slug: 'series', season_number: 1, parent_entry_id: 10 });
  const model = buildAppLibraryModel([parent, season]);

  assert.deepEqual(plain(detailTarget(season.id, undefined, model.entriesById)), {
    kind: 'detail', mediaType: 'tv', slug: 'series', season: '1'
  });
  assert.equal(findDetailEntry({ kind: 'detail', mediaType: 'tv', slug: 'series' }, model).id, parent.id);
  // The screen names the work, so deleting the playthrough it was opened from leaves the work's other one.
  const rewatch = entry({ id: 12, media_id: 20, media_type: 'movie', slug: 'rewatched', playthrough: 2 });
  const first = entry({ id: 13, media_id: 20, media_type: 'movie', slug: 'rewatched', playthrough: 1 });
  const opened = detailTarget(rewatch.id, rewatch, buildAppLibraryModel([rewatch, first]).entriesById);
  assert.equal(findDetailEntry(opened, buildAppLibraryModel([first])).id, first.id);
  // An old record link still finds the record it names.
  assert.equal(findDetailEntry({ kind: 'detail', entryId: 11 }, model).id, season.id);
  assert.equal(findCatalogEntry({ source: { provider: 'tmdb', id: '10', url: '' }, media_type: 'tv' }, model.library).id, parent.id);
});

test('route redirects apply setup, auth and permission priorities in order', () => {
  const base = {
    pathname: '/settings/providers', search: '',
    screen: { kind: 'settings', tab: 'providers' },
    setupCompleted: true, isStaff: false, libraryLoaded: true, entriesById: new Map()
  };

  assert.deepEqual(plain(appRedirect({ ...base, pathname: '/login', setupCompleted: false })), { kind: 'setup' });
  assert.deepEqual(plain(appRedirect({ ...base, pathname: '/login', screen: { kind: 'home' } })), { kind: 'home' });
  assert.deepEqual(plain(appRedirect(base)), { kind: 'settings', tab: 'account' });
});

test('legacy detail and catalog URLs normalize without changing canonical links', () => {
  const movie = entry({ id: 7, slug: 'movie-7' });
  const detail = { kind: 'detail', mediaType: 'movie', slug: 'movie-7' };
  const base = {
    search: '', setupCompleted: true, isStaff: true, libraryLoaded: true,
    detailEntry: movie, entriesById: new Map([[movie.id, movie]])
  };

  assert.deepEqual(plain(appRedirect({ ...base, pathname: '/library/movie/movie-7', screen: detail })), {
    kind: 'detail', mediaType: 'movie', slug: 'movie-7'
  });
  assert.equal(appRedirect({ ...base, pathname: '/movie/movie-7', screen: detail }), null);

  const catalog = {
    kind: 'catalog', season: '2', result: {
      source: { provider: 'tmdb', id: '7', url: '' }, media_type: 'tv',
      title: 'Series', release_year: 2026, images: { poster: { url: '' }, backdrop: { url: '' } }, total: 12
    }
  };
  const tv = entry({ id: 8, media_type: 'tv', slug: 'series', provider_id: '7' });
  assert.deepEqual(plain(appRedirect({ ...base, pathname: '/catalog/tv/tmdb/7/series', screen: catalog, catalogEntry: tv })), {
    kind: 'detail', mediaType: 'tv', slug: 'series', season: '2'
  });
  assert.equal(appRedirect({ ...base, pathname: '/catalog/tv/tmdb/7/series', search: '?title=Series&year=2026&total=12&season=2', screen: catalog }), null);
  assert.equal(appRedirect({ ...base, pathname: '/catalog/tv/tmdb/7', screen: catalog }), catalog);
});

test('a direct season entry URL redirects to its parent and selected season', () => {
  const parent = entry({ id: 10, media_type: 'tv', slug: 'series' });
  const season = entry({ id: 11, media_type: 'tv', media_id: 10, slug: 'series', season_number: 0, parent_entry_id: 10 });
  const entriesById = new Map([[parent.id, parent], [season.id, season]]);

  assert.deepEqual(plain(appRedirect({
    pathname: '/library/entry/11', search: '', screen: { kind: 'detail', entryId: 11 },
    setupCompleted: true, isStaff: true, libraryLoaded: true,
    entriesById, detailEntry: season
  })), {
    kind: 'detail', mediaType: 'tv', slug: 'series', season: '0'
  });
});
