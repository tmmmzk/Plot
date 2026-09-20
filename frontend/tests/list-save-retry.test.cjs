const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { QueryClient } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');

test('리스트 화면은 공백이 정리된 응답을 받아도 표지만 재시도하고 수정된 입력은 다시 저장한다', async () => {
  const client = new QueryClient();
  const keys = loadSource('src/lib/queryKeys.ts');
  const ordered = loadSource('src/lib/orderedSave.ts');
  const listCache = loadSource('src/lib/listCache.ts', {}, { './queryKeys': keys });
  let options = [];
  let detailsCalls = 0;
  let coverCalls = 0;
  let server = { id: 1, title: '기존', description: '', items: [] };
  client.setQueryData(keys.queryKeys.lists.detail(1), server);
  const { ListsScreen } = loadSource('src/features/lists/ListsScreen.tsx', {}, {
    react: React,
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null },
    '@tanstack/react-query': {
      useQueryClient: () => client,
      useQuery: () => ({ data: undefined, isPending: false }),
      useMutation: (config) => { options.push(config); return {}; },
    },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../lib/queryKeys': keys,
    '../../lib/listCache': listCache,
    '../../lib/orderedSave': ordered,
    '../../api': {
      updateMediaList: async (_id, payload) => {
        detailsCalls++;
        server = { ...server, title: payload.title.trim(), description: payload.description.trim() };
        return server;
      },
      uploadMediaListCover: async () => {
        coverCalls++;
        throw new Error('표지 실패');
      },
    },
  });
  let renderer;
  await act(async () => { renderer = create(React.createElement(ListsScreen, { library: [], preferences: {} })); });
  const attempt = async (payload) => {
    const config = options[1];
    options = [];
    const variables = { id: 1, payload, cover: { kind: 'replace', file: {}, focus: {} } };
    await act(async () => {
      try { await config.mutationFn(variables); assert.fail('expected cover failure'); }
      catch (error) { await config.onError(error, variables); }
    });
    // A cover-only failure does not update component state.
    if (!options.length) options = [null, config];
  };
  try {
    await attempt({ title: ' 제목 ', description: ' 설명 ' });
    assert.equal(client.getQueryData(keys.queryKeys.lists.detail(1)).title, '제목');
    await attempt({ title: ' 제목 ', description: ' 설명 ' });
    assert.equal(detailsCalls, 1);
    assert.equal(coverCalls, 2);
    await attempt({ title: '바꾼 제목', description: ' 설명 ' });
    assert.equal(detailsCalls, 2);
    assert.equal(coverCalls, 3);
  } finally {
    await act(async () => renderer.unmount());
    client.clear();
  }
});
