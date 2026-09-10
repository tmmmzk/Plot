const { test } = require('node:test');
const assert = require('node:assert/strict');
const { QueryClient, MutationObserver } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');
const { preferencesMutationScope } = loadSource('src/lib/preferences.ts');

const tick = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const client = new QueryClient();
  const requests = [];
  let saved = { theme: 'light', date_format: 'yyyy-mm-dd' };
  client.setQueryData(['preferences'], saved);
  const makeObserver = () => new MutationObserver(client, {
    scope: preferencesMutationScope,
    mutationFn: patch => new Promise((resolve, reject) => requests.push({
      patch,
      succeed() { saved = { ...saved, ...patch }; resolve({ ...saved }); },
      fail() { reject(new Error('Network failure')); }
    })),
    onSuccess: updated => client.setQueryData(['preferences'], updated)
  });
  return { client, requests, makeObserver };
}

test('preference writers across screens wait for older saves before sending the next patch', async () => {
  const { client, requests, makeObserver } = setup();
  const earlier = makeObserver().mutate({ date_format: 'yyyy.mm.dd' });
  const latest = makeObserver().mutate({ theme: 'dark' });
  await tick();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].patch, { date_format: 'yyyy.mm.dd' });
  requests[0].succeed();
  await earlier;
  await tick();
  assert.equal(requests.length, 2);
  requests[1].succeed();
  await latest;
  assert.deepEqual(client.getQueryData(['preferences']), { theme: 'dark', date_format: 'yyyy.mm.dd' });
  client.clear();
});

test('a failed preference save does not block the next theme choice', async () => {
  const { client, requests, makeObserver } = setup();
  const earlier = makeObserver().mutate({ date_format: 'yyyy.mm.dd' });
  const failure = assert.rejects(earlier, /Network failure/);
  const latest = makeObserver().mutate({ theme: 'dark' });
  await tick();
  assert.equal(requests.length, 1);
  requests[0].fail();
  await failure;
  await tick();
  assert.equal(requests.length, 2);
  requests[1].succeed();
  await latest;
  assert.deepEqual(client.getQueryData(['preferences']), { theme: 'dark', date_format: 'yyyy-mm-dd' });
  client.clear();
});
