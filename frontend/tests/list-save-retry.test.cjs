const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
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
    '../../components/ui': { PageScreen: 'PageScreen' },
    '@tanstack/react-query': {
      useQueryClient: () => client,
      useQuery: () => ({ data: undefined, isPending: false }),
      useMutation: (config) => { options.push(config); return {}; },
    },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../lib/queryKeys': keys,
    '../../lib/listCache': listCache,
    '../../lib/orderedSave': ordered,
    '../../api/lists': {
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
    '../../components/dialog/DialogPresence': { DialogPresence: 'DialogPresence' },
    './ListViews': { ListDetailView: 'ListDetailView', ListIndexView: 'ListIndexView' },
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

test('리스트 생성과 삭제는 성공하면 다이얼로그를 닫고 바로 화면을 이동한다', async () => {
  const keys = loadSource('src/lib/queryKeys.ts');
  const ordered = loadSource('src/lib/orderedSave.ts');
  const listCache = loadSource('src/lib/listCache.ts', {}, { './queryKeys': keys });
  const created = { id: 7, title: '새 리스트', description: '', items: [], item_count: 0 };
  const api = {
    addCatalogMediaToList: async () => created,
    addLibraryMediaToList: async () => created,
    createMediaList: async () => created,
    deleteMediaList: async () => undefined,
    deleteMediaListCover: async () => created,
    getMediaList: async () => created,
    listMediaLists: async () => [],
    saveMediaListItems: async () => created,
    updateMediaList: async () => created,
    updateMediaListCoverFocus: async () => created,
    uploadMediaListCover: async () => created
  };
  const { ListsScreen } = loadSource('src/features/lists/ListsScreen.tsx', {}, {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': require('@tanstack/react-query'),
    '../../api/lists': api,
    '../../components/dialog/DestructiveActionConfirm': {
      DestructiveActionConfirm: ({ onConfirm }) => React.createElement('button', { id: 'confirm-delete', onClick: onConfirm })
    },
    '../../components/dialog/DialogFrame': {
      DialogFrame: (props) => React.createElement('delete-dialog', props, props.children)
    },
    '../../components/dialog/DialogPresence': { DialogPresence: ({ children }) => children ?? null },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../components/ui': {
      ActionButton: 'button', LoadingState: 'span', Notice: 'div', PageHeading: 'h1', PageScreen: ({ as = 'section', utility: _utility, ...props }) => React.createElement(as, props)
    },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../lib/listCache': listCache,
    '../../lib/orderedSave': ordered,
    '../../lib/queryKeys': keys,
    './ListItemsEditors': { AddListItemsDialog: () => null },
    './ListMetadataDialog': {
      ListMetadataDialog: (props) => React.createElement('list-metadata-dialog', props)
    },
    './ListShareDialog': { ListShareDialog: () => null },
    './ListViews': {
      ListIndexView: ({ onCreate }) => React.createElement('button', { id: 'create-list', onClick: onCreate }),
      ListDetailView: ({ onDelete }) => React.createElement('button', { id: 'delete-list', onClick: onDelete })
    }
  });

  const renderScreen = async (client, navigations, listId) => {
    let renderer;
    await act(async () => {
      renderer = create(React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(ListsScreen, {
          library: [], listId, loadingLibrary: false,
          onNavigate: (target) => navigations.push(target),
          onOpenCatalog() {}, onOpenDetail() {}, preferences: {}
        })
      ));
    });
    return renderer;
  };

  const createClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  createClient.setQueryData(keys.queryKeys.lists.all, []);
  const createNavigations = [];
  const createRenderer = await renderScreen(createClient, createNavigations, undefined);
  await act(async () => createRenderer.root.findByProps({ id: 'create-list' }).props.onClick());
  await act(async () => {
    createRenderer.root.findByType('list-metadata-dialog').props.onSave({ title: created.title, description: '' }, { kind: 'keep' });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  // The screen remounts for the new list, so the dialog leaves without its exit motion.
  assert.deepEqual(createNavigations, [created.id]);
  assert.equal(createRenderer.root.findAllByType('list-metadata-dialog').length, 0);
  await act(async () => createRenderer.unmount());
  createClient.clear();

  const deleteClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  deleteClient.setQueryData(keys.queryKeys.lists.all, [created]);
  deleteClient.setQueryData(keys.queryKeys.lists.detail(created.id), created);
  const deleteNavigations = [];
  const deleteRenderer = await renderScreen(deleteClient, deleteNavigations, created.id);
  await act(async () => deleteRenderer.root.findByProps({ id: 'delete-list' }).props.onClick());
  await act(async () => {
    deleteRenderer.root.findByProps({ id: 'confirm-delete' }).props.onClick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.deepEqual(deleteNavigations, [undefined]);
  assert.equal(deleteRenderer.root.findAllByType('delete-dialog').length, 0);
  await act(async () => deleteRenderer.unmount());
  deleteClient.clear();
});

test('리스트의 라이브러리 작품은 목록을 받기 전에도 슬러그 주소로 열고, 미리보기가 담긴 작품만 카탈로그로 연다', async () => {
  let detail;
  const list = { id: 1, title: '리스트', description: '', kind: 'manual', items: [], rules: null, share_path: '' };
  const { ListsScreen } = loadSource('src/features/lists/ListsScreen.tsx', {}, {
    react: React,
    'react/jsx-runtime': { jsx: (type, props) => { if (type === 'ListDetailView') detail = props; return null; }, jsxs: () => null },
    '../../components/ui': { PageScreen: 'PageScreen' },
    '@tanstack/react-query': {
      useQueryClient: () => new QueryClient(),
      useQuery: ({ queryKey }) => ({ data: queryKey.includes(1) ? list : [], isPending: false }),
      useMutation: () => ({}),
    },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../lib/queryKeys': loadSource('src/lib/queryKeys.ts'),
    '../../api/lists': new Proxy({}, { get: () => async () => undefined }),
    '../../components/dialog/DialogPresence': { DialogPresence: 'DialogPresence' },
    './ListViews': { ListDetailView: 'ListDetailView', ListIndexView: 'ListIndexView' },
    './openListItem': loadSource('src/features/lists/openListItem.ts'),
  });
  const opened = [];
  await act(async () => {
    create(React.createElement(ListsScreen, {
      library: [], listId: 1, loadingLibrary: true, preferences: {},
      onOpenWork: (work) => opened.push(['work', work.media_type, work.slug]),
      onOpenCatalog: (result) => opened.push(['catalog', result.source.id]),
    }));
  });
  const item = { id: 7, slug: 'tracked', media_type: 'movie', source: { provider: 'tmdb', id: '7', url: '' }, classification: { automatic: 'movie', override: null, effective: 'movie' } };
  detail.onOpenItem({ ...item, preview: null });
  detail.onOpenItem({ ...item, slug: 'listed', source: { ...item.source, id: '8' }, preview: {} });
  assert.deepEqual(opened, [['work', 'movie', 'tracked'], ['catalog', '8']]);
});
