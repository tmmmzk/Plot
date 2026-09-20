const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

function loadClient(fetch, cookie = '') {
  return loadSource('src/api/client.ts', {
    AbortController, Error, FormData, Headers, document: { cookie }, fetch,
    window: { clearTimeout, setTimeout }
  });
}

test('API 오류는 구조화된 필드 검증 메시지를 같은 형식으로 전달한다', async () => {
  const client = loadClient(async () => new Response(JSON.stringify({
    detail: [{ loc: ['body', 'email'], msg: '올바른 이메일을 입력해 주세요' }]
  }), { status: 422, headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(client.apiFetch('/api/test'), (error) => {
    assert.equal(error.message, '올바른 이메일을 입력해 주세요');
    assert.deepEqual(JSON.parse(JSON.stringify(error.fields)), { email: ['올바른 이메일을 입력해 주세요'] });
    return true;
  });
});

test('일반 400 오류와 호스트 거부 안내를 구분한다', async () => {
  const general = loadClient(async () => new Response('', { status: 400 }));
  await assert.rejects(general.apiFetch('/api/test'), /요청 내용을 확인해 주세요/);
  const host = loadClient(async () => new Response('<html>DisallowedHost: Invalid HTTP_HOST header</html>', { status: 400 }));
  await assert.rejects(host.apiFetch('/api/test'), /호스트 설정/);
});

test('빈 성공 응답은 undefined이고 잘못된 JSON 성공 응답은 명시적인 오류다', async () => {
  const empty = loadClient(async () => new Response('', { status: 200 }));
  assert.equal(await empty.apiFetch('/api/test'), undefined);
  const invalid = loadClient(async () => new Response('not-json', { status: 200 }));
  await assert.rejects(invalid.apiFetch('/api/test'), /응답 형식/);
});

test('호출자 취소는 그대로 전달하고 시간 제한은 API 오류로 구분한다', async () => {
  const fetch = (_path, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  const client = loadClient(fetch);
  const controller = new AbortController();
  const cancelled = client.apiFetch('/api/test', { signal: controller.signal }, 100);
  controller.abort();
  await assert.rejects(cancelled, (error) => error.name === 'AbortError');
  await assert.rejects(client.apiFetch('/api/test', {}, 1), (error) => error.status === 408);
});

test('시간 제한은 CSRF 준비에도 적용된다', async () => {
  const fetch = (_path, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  const client = loadClient(fetch);
  await assert.rejects(client.apiFetch('/api/test', { method: 'POST' }, 1), (error) => error.status === 408);
});

test('사용자 지정 사유로 취소해도 요청의 모든 단계에서 AbortError를 전달한다', async () => {
  for (const phase of ['before', 'csrf', 'fetch', 'body']) {
    for (const reason of [new Error('화면 이동'), '화면 이동']) {
      const controller = new AbortController();
      let reached;
      const started = new Promise(resolve => { reached = resolve; });
      const waitForAbort = signal => new Promise((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        reached();
      });
      const paths = [];
      const client = loadClient(async (path, { signal }) => {
        paths.push(path);
        if (phase === 'body') {
          return { ok: true, status: 200, text: () => waitForAbort(signal) };
        }
        return waitForAbort(signal);
      });
      if (phase === 'before') controller.abort(reason);
      const pending = client.apiFetch('/api/test', {
        method: phase === 'csrf' ? 'POST' : 'GET', signal: controller.signal
      });
      const rejected = assert.rejects(pending, error => {
        assert.equal(error.name, 'AbortError', phase);
        assert.equal(error instanceof client.ApiError, false, phase);
        return true;
      });
      await started;
      controller.abort(reason);
      await rejected;
      assert.deepEqual(paths, [phase === 'csrf' ? '/api/auth/csrf' : '/api/test']);
    }
  }
});
