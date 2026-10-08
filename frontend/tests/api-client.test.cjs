const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loadSource } = require('./load-source.cjs');

const snapshot = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_contract.openapi.json'), 'utf8'));

function loadClient(fetch, cookie = '') {
  return loadSource('src/api/client.ts', {
    AbortController, Error, FormData, Headers, document: { cookie }, fetch,
    window: { clearTimeout, setTimeout }
  }, { '../types/catalog.generated': loadSource('src/types/catalog.generated.ts') });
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

test('새 계약 표식을 조회와 저장에 보내고 계약 오류를 다른 409와 구분한다', async () => {
  const requests = [];
  const message = '새 버전이 배포되었습니다. 페이지를 새로고침해 주세요.';
  const client = loadClient(async (path, options) => {
    requests.push({ path, headers: options.headers });
    return new Response(JSON.stringify({ detail: message, code: 'contract_mismatch' }), { status: 409 });
  }, 'csrftoken=test-csrf');
  for (const method of ['GET', 'PATCH']) {
    await assert.rejects(client.apiFetch('/api/media/library/1', { method }), error => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'contract_mismatch');
      assert.equal(error.message, message);
      return true;
    });
  }
  assert.equal(requests.length, 2);
  // The marker comes from the generated types, which carry the server's contract snapshot version.
  for (const request of requests) assert.equal(request.headers.get('X-Plot-Catalog-Contract'), snapshot.info.version);
  const conflict = loadClient(async () => new Response(JSON.stringify({ detail: '작품이 변경되었습니다' }), { status: 409 }));
  await assert.rejects(conflict.apiFetch('/api/test'), error => error.code === undefined);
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
