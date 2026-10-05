const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

test('라이브러리·리스트 추가는 검색 결과의 작품 요약만 seed로 보내고 응답의 사실은 되돌려 보내지 않는다', async () => {
  const requests = [];
  const apiFetch = async (path, options) => { requests.push({ path, body: JSON.parse(options.body) }); };
  const library = loadSource('src/api/library.ts', {}, { './client': { apiFetch } });
  const lists = loadSource('src/api/lists.ts', {}, { './client': { apiFetch }, './library': library });
  const seed = {
    source: { provider: 'tmdb', id: '1', url: 'https://www.themoviedb.org/tv/1' }, media_type: 'tv', title: 'Long series', release_year: 2020,
    images: { poster: { url: '/images/proxy/poster' } }
  };
  const result = {
    ...seed, total: 1000, original_title: null, classification: { automatic: 'anime', basis: 'genres' }, context_category: 'anime',
    images: { poster: { url: '/images/proxy/poster' }, backdrop: { url: '/images/proxy/backdrop' } }, progress_unit: 'episode',
    catalog: { credits: { performances: { items: [{ performer: { name: 'x'.repeat(600_000) } }] } } }
  };
  await library.addToLibrary({ item: library.additionSeed(result), status: 'planned', progress: { value: 0, total: 1000 }, library_category_override: null });
  await lists.addCatalogMediaToList(1, result);
  assert.deepEqual(requests.map((request) => request.path), ['/api/media/library', '/api/media/lists/1/items']);
  assert.deepEqual(requests[0].body, { item: seed, status: 'planned', progress: { value: 0, total: 1000 }, library_category_override: null });
  assert.deepEqual(requests[1].body, seed);
});
