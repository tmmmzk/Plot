const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

test('큰 TV 출연 원본을 라이브러리·리스트 추가에 되돌려 보내지 않고 다른 작품 사실을 보존한다', async () => {
  const requests = [];
  const apiFetch = async (path, options) => { requests.push({ path, body: JSON.parse(options.body) }); };
  const library = loadSource('src/api/library.ts', {}, { './client': { apiFetch } });
  const lists = loadSource('src/api/lists.ts', {}, { './client': { apiFetch }, './library': library });
  const result = { provider_key: 'tmdb', provider_id: '1', media_type: 'tv', title: 'Long series', raw: {
    name: 'Long series', number_of_episodes: 1000,
    aggregate_credits: { cast: [{ id: 10, name: 'Actor', roles: [{ character: 'Role', credit_id: 'a', episode_count: 1000 }] }], crew: [{ biography: 'x'.repeat(600_000) }] }
  } };
  assert.ok(Buffer.byteLength(JSON.stringify(result.raw), 'utf8') > 500_000);
  await library.addToLibrary(result);
  await lists.addCatalogMediaToList(1, result);
  for (const request of requests) {
    assert.deepEqual(request.body.raw, { name: 'Long series', number_of_episodes: 1000 });
    assert.ok(Buffer.byteLength(JSON.stringify(request.body.raw), 'utf8') < 500_000);
  }
  assert.equal(result.raw.aggregate_credits.cast.length, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(result.raw), 'utf8') > 500_000);
});
