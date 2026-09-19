const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const routing = require('../src/app/routing.ts');
const originalWindow = globalThis.window;
afterEach(() => {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
});
function routingWithWindow(window) {
  globalThis.window = window;
  return routing;
}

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
      provider_key: 'open-library', provider_id: '/works/OL123W', media_type: mediaType,
      title: 'A: 작품 - 원제!', subtitle: 'Original Title', provider_name: 'Open Library',
      year: 2026, total: 12, poster_url: '/poster?size=2', external_url: 'https://example.com/work'
    } };
    window.location = new URL(screenPath(screen), 'http://localhost');
    const restored = screenFromLocation();
    assert.equal(restored.kind, 'catalog');
    assert.equal(restored.season, screen.season);
    for (const [key, value] of Object.entries(screen.result)) assert.equal(restored.result[key], value);
    assert.equal(screenPath(restored), screenPath(screen));
  });
}

test('catalog direct links preserve category independently of native identity', () => {
  const window = { history: { state: null }, location: new URL('http://localhost/') };
  const { screenPath, screenFromLocation } = routingWithWindow(window);
  for (const [provider, native, category] of [['kakao-books', 'book', 'manga'], ['tmdb', 'tv', 'anime']]) {
    const screen = { kind: 'catalog', result: {
      provider_key: provider, provider_id: '123', media_type: native, library_category: category,
      title: '작품', year: null, total: null
    } };
    window.location = new URL(screenPath(screen), 'http://localhost');
    const restored = screenFromLocation();
    assert.equal(restored.result.library_category, category);
    assert.equal(restored.result.media_type, native);
    assert.equal(restored.result.provider_id, '123');
    for (const value of ['', 'invalid']) {
      window.location.searchParams.set('category', value);
      assert.equal(screenFromLocation().result.library_category, undefined);
    }
    window.location.searchParams.delete('category');
    assert.equal(screenFromLocation().result.library_category, undefined);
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

  for (const suffix of ['0', '-1', 'abc']) {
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
