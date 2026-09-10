const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

test('search page survives refresh without a cursor; invalid page returns to first', () => {
  const window = { location: new URL('http://localhost'), history: { state: null } };
  const { screenPath, screenFromLocation } = loadSource('src/app/routing.ts', { window });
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

for (const mediaType of ['movie', 'tv', 'book']) {
  test(`catalog ${mediaType} survives a fresh tab with title, provider identity and season`, () => {
    const window = { history: { state: null }, location: new URL('http://localhost/') };
    const { screenPath, screenFromLocation } = loadSource('src/app/routing.ts', { window });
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

test('repeated category searches discard prior page and cursor', () => {
  const window = { location: new URL('http://localhost'), history: { state: null } };
  const { screenPath, screenFromLocation } = loadSource('src/app/routing.ts', { window });
  for (const query of ['원피스', 'love', '결과없는검색']) {
    for (const mediaType of ['', 'movie', 'tv', 'anime', 'manga', 'game', 'book']) {
      window.location = new URL(screenPath({ kind: 'search', query, mediaType }), 'http://localhost');
      const restored = screenFromLocation();
      assert.equal(restored.page, 1);
      assert.equal(restored.cursor, undefined);
      assert.equal(restored.mediaType, mediaType);
      assert.equal(restored.query, query);
    }
  }
});
