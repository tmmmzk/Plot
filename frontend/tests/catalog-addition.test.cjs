const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

test('라이브러리·리스트 추가는 작품 식별과 검색 seed만 보내고 응답의 사실은 되돌려 보내지 않는다', async () => {
  const requests = [];
  const apiFetch = async (path, options) => { requests.push({ path, body: JSON.parse(options.body) }); };
  const library = loadSource('src/api/library.ts', {}, { './client': { apiFetch } });
  const lists = loadSource('src/api/lists.ts', {}, { './client': { apiFetch }, './library': library });
  const seed = {
    provider_key: 'tmdb', provider_id: '1', media_type: 'tv', title: 'Long series', subtitle: '', year: 2020,
    poster_url: '/images/proxy/poster', external_url: 'https://www.themoviedb.org/tv/1'
  };
  const result = {
    ...seed, total: 1000, provider_name: 'TMDB', original_title: null, library_category: 'anime', classification_basis: 'genres', context_category: 'anime',
    backdrop_url: '/images/proxy/backdrop', progress_unit: 'episode',
    catalog: { credits: { performances: { items: [{ performer: { name: 'x'.repeat(600_000) } }] } } }
  };
  await library.addToLibrary({ ...library.additionSeed(result), status: 'planned', progress: { value: 0, total: 1000 }, library_category_override: null });
  await lists.addCatalogMediaToList(1, result);
  assert.deepEqual(requests.map((request) => request.path), ['/api/media/library', '/api/media/lists/1/items']);
  assert.deepEqual(requests[0].body, { ...seed, status: 'planned', progress: { value: 0, total: 1000 }, library_category_override: null });
  assert.deepEqual(requests[1].body, seed);
});
