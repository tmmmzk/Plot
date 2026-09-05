const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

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
