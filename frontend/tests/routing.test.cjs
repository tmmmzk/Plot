const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { loadSource } = require('./load-source.cjs');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const plain = value => JSON.parse(JSON.stringify(value));
// Routing reads the window it runs in, so each test loads it with its own.
function routingWithWindow(window) {
  return loadSource('src/app/routing.ts', { window }, { react: React, '../lib/mediaDefinitions': definitions });
}
const routing = routingWithWindow(undefined);

test('search page survives refresh without a cursor; invalid page returns to first', () => {
  const window = { location: new URL('http://localhost'), history: { state: null } };
  const { screenPath, screenFromLocation } = routingWithWindow(window);
  const screen = { kind: 'search', query: '체인소맨', mediaType: 'manga', page: 3 };
  window.location = new URL(screenPath(screen), 'http://localhost');
  assert.equal(screenFromLocation().page, 3);
  assert.equal(screenFromLocation().cursor, undefined);
  assert.equal(screenFromLocation().query, screen.query);
  for (const suffix of ['page=0', 'page=abc', 'page=10001', 'page=1&cursor=x']) {
    window.location = new URL(`http://localhost/search?query=test&${suffix}`);
    assert.equal(screenFromLocation().page, 1);
    assert.equal(screenFromLocation().cursor, undefined);
  }
  assert.doesNotMatch(screenPath({ kind: 'search', query: 'new', mediaType: 'manga' }), /page=|cursor=/);
});

test('library details and TV seasons survive direct navigation without history state', () => {
  const window = { location: new URL('http://localhost/'), history: { state: null } };
  const { screenPath, screenFromLocation, detailScreenForItem } = routingWithWindow(window);
  for (const mediaType of ['movie', 'book', 'tv']) {
    const screen = detailScreenForItem({ id: 42, media_type: mediaType, slug: '작품-42' });
    window.location = new URL(screenPath(screen), 'http://localhost');
    assert.equal(screenFromLocation().kind, 'detail');
    assert.equal(screenFromLocation().mediaType, mediaType);
    assert.equal(screenFromLocation().slug, '작품-42');
    if (mediaType === 'tv') {
      for (const season of ['0', '2']) {
        window.location = new URL(screenPath({ ...screen, season }), 'http://localhost');
        assert.equal(screenFromLocation().season, season);
        assert.equal(screenFromLocation().slug, '작품-42');
      }
    }
  }
  window.location = new URL(screenPath({ kind: 'detail', entryId: 42 }), 'http://localhost');
  assert.equal(screenFromLocation().entryId, 42);
});

for (const mediaType of ['movie', 'tv', 'book']) {
  test(`catalog ${mediaType} survives a fresh tab with title, provider identity and season`, () => {
    const window = { history: { state: null }, location: new URL('http://localhost/') };
    const { screenPath, screenFromLocation } = routingWithWindow(window);
    const screen = { kind: 'catalog', season: mediaType === 'tv' ? '0' : undefined, result: {
      source: { provider: 'open-library', id: '/works/OL123W', url: 'https://example.com/work' }, media_type: mediaType,
      title: 'A: 작품 - 원제!', release_year: 2026, total: 12, images: { poster: { url: '/poster?size=2' }, backdrop: { url: '' } }
    } };
    window.location = new URL(screenPath(screen), 'http://localhost');
    const restored = screenFromLocation();
    assert.equal(restored.kind, 'catalog');
    assert.equal(restored.season, screen.season);
    for (const [key, value] of Object.entries(screen.result)) assert.deepEqual(plain(restored.result[key]), value);
    assert.equal(screenPath(restored), screenPath(screen));
  });
}

test('catalog direct links preserve category independently of native identity', () => {
  const window = { history: { state: null }, location: new URL('http://localhost/') };
  const { screenPath, screenFromLocation } = routingWithWindow(window);
  for (const [provider, native, category] of [['kakao-books', 'book', 'manga'], ['tmdb', 'tv', 'anime']]) {
    const screen = { kind: 'catalog', result: {
      source: { provider, id: '123', url: '' }, media_type: native, classification: { automatic: category, basis: 'genres' },
      title: '작품', release_year: null, total: null, images: { poster: { url: '' }, backdrop: { url: '' } }
    } };
    window.location = new URL(screenPath(screen), 'http://localhost');
    const restored = screenFromLocation();
    // The link's category is the one the screen showed; the server classifies the work again.
    assert.equal(restored.result.context_category, category);
    assert.equal(restored.result.classification, undefined);
    assert.equal(restored.result.progress_unit, definitions.progressUnits[native]);
    assert.equal(restored.result.media_type, native);
    assert.equal(restored.result.source.id, '123');
    for (const value of ['', 'invalid']) {
      window.location.searchParams.set('category', value);
      assert.equal(screenFromLocation().result.context_category, undefined);
    }
    window.location.searchParams.delete('category');
    assert.equal(screenFromLocation().result.context_category, undefined);
  }
});

test('list index and detail URLs survive refresh', () => {
  const window = { history: { state: null }, location: new URL('http://localhost/lists') };
  const { screenPath, screenFromLocation } = routingWithWindow(window);

  assert.equal(screenFromLocation().kind, 'lists');
  assert.equal(screenFromLocation().listId, undefined);
  assert.equal(screenPath({ kind: 'lists' }), '/lists');

  window.location = new URL('http://localhost/lists/42');
  assert.equal(screenFromLocation().kind, 'lists');
  assert.equal(screenFromLocation().listId, 42);
  assert.equal(screenPath({ kind: 'lists', listId: 42 }), '/lists/42');

  for (const suffix of ['0', '-1', '1e2', 'abc']) {
    window.location = new URL(`http://localhost/lists/${suffix}`);
    assert.equal(screenFromLocation().kind, 'not-found');
  }
});

test('timeline has a stable direct URL', () => {
  const window = { history: { state: null }, location: new URL('http://localhost/timeline') };
  const { screenPath, screenFromLocation } = routingWithWindow(window);

  assert.equal(screenFromLocation().kind, 'timeline');
  assert.equal(screenPath({ kind: 'timeline' }), '/timeline');
});

test('setup has a stable direct URL', () => {
  const window = { history: { state: null }, location: new URL('http://localhost/setup') };
  const { screenPath, screenFromLocation } = routingWithWindow(window);

  assert.equal(screenFromLocation().kind, 'setup');
  assert.equal(screenPath({ kind: 'setup' }), '/setup');
});

test('discover media tabs have stable direct URLs', () => {
  const window = { history: { state: null }, location: new URL('http://localhost/discover') };
  const { screenPath, screenFromLocation } = routingWithWindow(window);

  assert.equal(screenFromLocation().kind, 'discover');
  assert.equal(screenFromLocation().mediaType, 'movie');
  assert.equal(screenPath({ kind: 'discover', mediaType: 'movie' }), '/discover');

  window.location = new URL('http://localhost/discover/anime');
  assert.equal(screenFromLocation().kind, 'discover');
  assert.equal(screenFromLocation().mediaType, 'anime');
  assert.equal(screenPath({ kind: 'discover', mediaType: 'anime' }), '/discover/anime');

  window.location = new URL('http://localhost/discover/invalid');
  assert.equal(screenFromLocation().kind, 'not-found');
});

test('Replay has stable direct URLs for the years it can count', () => {
  const { screenFromUrl, screenPath } = routing;

  assert.deepEqual(plain(screenFromUrl(new URL('http://localhost/stats/replay'))), { kind: 'replay' });
  assert.deepEqual(plain(screenFromUrl(new URL('http://localhost/stats/replay/9998'))), { kind: 'replay', year: 9998 });
  // The server counts a year up to the day after it.
  assert.equal(screenFromUrl(new URL('http://localhost/stats/replay/9999')).kind, 'not-found');
  assert.equal(screenPath({ kind: 'replay' }), '/stats/replay');
});

test('unknown and malformed paths render the not-found screen instead of home', () => {
  const window = { history: { state: null }, location: new URL('http://localhost/missing') };
  const { screenFromLocation } = routingWithWindow(window);

  for (const path of ['/missing', '/movie/example/extra', '/settings/unknown', '/tv/example/season']) {
    window.location = new URL(path, 'http://localhost');
    assert.equal(screenFromLocation().kind, 'not-found', path);
  }

  window.location = new URL('/', 'http://localhost');
  assert.equal(screenFromLocation().kind, 'home');
});

test('URL parsing is independent from browser state and rejects malformed path encoding', () => {
  const { publicRouteFromPath, screenFromUrl } = routing;

  assert.deepEqual(plain(screenFromUrl(new URL('http://localhost/search?query=%20test%20&type=invalid&page=abc'))), {
    kind: 'search', query: 'test', mediaType: '', page: 1
  });
  assert.equal(screenFromUrl(new URL('http://localhost/movie/%E0%A4%A')).kind, 'not-found');
  assert.equal(screenFromUrl(new URL('http://localhost/catalog/movie/tmdb/42/%E0%A4%A')).kind, 'not-found');
  assert.equal(screenFromUrl(new URL('http://localhost/library/entry/1e2')).kind, 'not-found');
  assert.equal(publicRouteFromPath('/shared/lists/%E0%A4%A'), null);
  assert.deepEqual(plain(publicRouteFromPath('/shared/lists/list%20token/')), { kind: 'shared-list', token: 'list token' });
});

test('auth paths and legacy catalog history state have explicit boundaries', () => {
  const { authModeFromPath, screenFromUrl } = routing;
  const catalog = { kind: 'catalog', result: {
    source: { provider: 'tmdb', id: '42', url: '' }, media_type: 'movie', title: '작품',
    release_year: null, images: { poster: { url: '' }, backdrop: { url: '' } }, total: null,
    preview: { edition: null, volume: null, game_type: null, version_title: null, platforms: [], creators: [] }
  } };

  assert.equal(authModeFromPath('/register'), 'register');
  assert.equal(authModeFromPath('/login'), 'login');
  assert.equal(screenFromUrl(new URL('http://localhost/movie/%EC%9E%91%ED%92%88'), { screen: catalog }), catalog);
  assert.equal(screenFromUrl(new URL('http://localhost/movie'), { screen: catalog }).kind, 'category');
  assert.equal(screenFromUrl(new URL('http://localhost/old-catalog-link'), { screen: catalog }).kind, 'not-found');
  assert.equal(screenFromUrl(new URL('http://localhost/login')).kind, 'home');
  // A result saved before card previews carried the provider's facts instead; the screen fetches them.
  const beforePreview = { kind: 'catalog', result: { ...catalog.result, preview: undefined, catalog: { overview: null } } };
  const reopened = plain(screenFromUrl(new URL('http://localhost/movie/%EC%9E%91%ED%92%88'), { screen: beforePreview }).result);
  assert.deepEqual([reopened.preview, 'catalog' in reopened], [catalog.result.preview, false]);
  // A catalog result an earlier release saved in history has the provider's flat fields; it becomes a summary.
  const saved = { kind: 'catalog', result: {
    provider_key: 'tmdb', provider_id: '42', provider_name: 'TMDB', media_type: 'movie', title: '작품', year: 2020,
    poster_url: '/poster.jpg', external_url: 'https://www.themoviedb.org/movie/42', backdrop_url: '', total: null, catalog: { overview: null }
  } };
  for (const path of ['/catalog/movie/tmdb/42/작품?title=작품', '/movie/작품']) {
    const restored = screenFromUrl(new URL(`http://localhost${path}`), { screen: saved });
    assert.equal(restored.kind, 'catalog', path);
    assert.deepEqual(plain(restored.result.source), { provider: 'tmdb', id: '42', url: path.startsWith('/movie') ? 'https://www.themoviedb.org/movie/42' : '' });
  }
  // The old title-only path names no work by itself, so only the saved result can open it.
  const legacy = plain(screenFromUrl(new URL('http://localhost/movie/작품'), { screen: saved }).result);
  assert.deepEqual([legacy.release_year, legacy.images.poster.url, 'provider_key' in legacy, 'catalog' in legacy], [2020, '/poster.jpg', false, false]);
  // A saved result naming no provider is left for the URL to describe.
  assert.notEqual(screenFromUrl(new URL('http://localhost/movie/작품'), { screen: { kind: 'catalog', result: { title: '작품' } } }).kind, 'catalog');
});

test('screen navigation restores the URL-derived screen on popstate', () => {
  const { act, create } = require('react-test-renderer');
  const listeners = new Map();
  let url = new URL('http://localhost/');
  let state = null;
  const window = {
    get location() { return url; },
    history: {
      get state() { return state; },
      pushState(nextState, _title, path) { state = nextState; url = new URL(path, url); },
      replaceState(nextState, _title, path) { state = nextState; url = new URL(path, url); }
    },
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type) { listeners.delete(type); },
    scrollTo() {}
  };
  const { useScreenNavigation } = routingWithWindow(window);
  let navigation;
  function Harness() {
    navigation = useScreenNavigation();
    return null;
  }

  let renderer;
  act(() => { renderer = create(React.createElement(Harness)); });
  act(() => navigation.navigate({ kind: 'category', mediaType: 'movie' }));
  assert.equal(url.pathname, '/movie');
  assert.equal(navigation.screen.kind, 'category');

  url = new URL('http://localhost/tv/series');
  state = null;
  act(() => listeners.get('popstate')());
  assert.equal(navigation.screen.kind, 'tv-series');
  act(() => renderer.unmount());
});
