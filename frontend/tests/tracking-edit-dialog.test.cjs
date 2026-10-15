const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const { act, create } = require('react-test-renderer');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');

const keys = loadSource('src/lib/queryKeys.ts');
const { additionSeed } = loadSource('src/api/library.ts', {}, { './client': { apiFetch() {} } });

const definitions = loadSource('src/lib/mediaDefinitions.ts');

function loadDialog(library) {
  const passthrough = ({ children }) => React.createElement(React.Fragment, null, children);
  return loadSource('src/features/tracking/TrackingDialogs.tsx', {}, {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@tanstack/react-query': require('@tanstack/react-query'),
    '../../api/library': { additionSeed, ...library },
    '../../components/dialog/DialogFrame': { DialogFrame: passthrough },
    '../../components/dialog/DialogForm': loadSource('src/components/dialog/DialogForm.tsx', {}, { 'react/jsx-runtime': jsxRuntime }),
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/ui': {
      ActionButton: ({ children, loading: _loading, loadingLabel: _loadingLabel, variant: _variant, ...props }) => React.createElement('button', props, children),
      FormField: ({ children, label }) => React.createElement('label', null, label, children('field')),
      FormFieldGroup: ({ children, label }) => React.createElement('fieldset', null, React.createElement('legend', null, label), children),
      Notice: ({ children }) => React.createElement('p', null, children),
      OverflowText: ({ children }) => React.createElement('span', null, children),
      Select: 'select',
      TextArea: 'textarea',
      TextInput: 'input',
    },
    '../../lib/mediaByline': loadSource('src/lib/mediaByline.ts'),
    '../../lib/mediaDefinitions': { getMediaTypeLabel: (type) => type, mediaTypes: [], statusLabels: definitions.statusLabels, statusOrder: definitions.statusOrder },
    '../../lib/queryKeys': keys,
    '../../lib/trackingCache': { applyItemChange: async () => {}, applyTrackingChange: async () => {} },
  });
}

// A search result's facts with nobody credited.
const noFacts = { contributors: { people: { items: [] } } };
const preferences = { locale: 'ko-KR', set_finished_on_complete: true, set_started_on_progress: true };
const work = (overrides = {}) => ({
  id: 2, slug: 'book', title: '다시 읽은 책', original_title: null, media_type: 'book', release_year: null, progress_unit: 'page',
  classification: { automatic: 'book', override: null, effective: 'book' },
  source: { provider: 'yes24', id: '2', url: '', supports_refresh: true }, catalog: {}, next_release: null, refreshed: false,
  images: { poster: { url: '', default_url: '', custom: false }, backdrop: { url: '', default_url: '', custom: false, focus: { x: 0.5, y: 0.5 } }, point_color: '' },
  ...overrides,
});
const record = (overrides = {}) => ({
  id: 2, status: 'completed', score: null, notes: '', created_at: '', updated_at: '',
  scope: { kind: 'work', playthrough: 1, season_number: null, parent_id: null, season: null, summary: null },
  progress: { value: 300, total: 300, unit: 'page' }, dates: { started: null, finished: null },
  ...overrides,
});
const change = { media_id: 2, entry_id: 2, trackings: [], library: [], synced_season_count: 0 };

async function renderAndSubmit(element, change) {
  const client = new QueryClient();
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(QueryClientProvider, { client }, element));
  });
  try {
    if (change) await act(async () => change(renderer.root));
    await act(async () => renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }));
  } finally {
    await act(async () => renderer.unmount());
    client.clear();
  }
}

const chooseCategory = (value) => (root) => root.findAllByType('select')[0].props.onChange({ target: { value } });

test('기록 창에서 점수만 바꿔 저장하면 API에 회차 값이 가지 않는다', async () => {
  const calls = [];
  const watched = record({
    id: 1, progress: { value: 1, total: 1, unit: 'item' }, score: 9,
    dates: { started: { date: '2026-05-01', unknown: false }, finished: { date: '2026-05-02', unknown: false } },
  });
  const { TrackingEditDialog } = loadDialog({
    updateTracking: async (id, patch) => { calls.push({ id, patch: JSON.parse(JSON.stringify(patch)) }); return change; },
    updateItemCategory: async () => assert.fail('the category did not change'),
  });
  await renderAndSubmit(
    React.createElement(TrackingEditDialog, { item: work({ id: 1, media_type: 'movie', progress_unit: 'item' }), record: watched, onClose() {}, onDeleted() {}, preferences }),
    (root) => root.find((node) => node.type === 'input' && node.props.placeholder === '0 - 10').props.onChange({ target: { value: '9.5' } }),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 1);
  assert.equal('repeats' in calls[0].patch, false);
  // The category is the work's, so a record save never carries it.
  assert.equal('library_category_override' in calls[0].patch, false);
  assert.equal(calls[0].patch.score, 9.5);
  assert.deepEqual(calls[0].patch.dates, { started: { date: '2026-05-01' }, finished: { date: '2026-05-02' } });
  assert.deepEqual(calls[0].patch.progress, { value: 1, total: 1 });
});

test('기록 창에서 분류만 바꾸면 작품 분류만 저장하고 기록은 다시 보내지 않는다', async () => {
  const calls = [];
  const { TrackingEditDialog } = loadDialog({
    updateItemCategory: async (id, category) => { calls.push(['category', id, category]); return { item: work(), library: [] }; },
    updateTracking: async () => { calls.push(['record']); return change; },
  });
  await renderAndSubmit(
    React.createElement(TrackingEditDialog, { item: work(), record: record(), onClose() {}, onDeleted() {}, preferences }),
    chooseCategory('manga'),
  );
  assert.deepEqual(calls, [['category', 2, 'manga']]);
});

test('기록과 분류를 함께 바꾸면 기록을 먼저 저장하고, 기록이 거절되면 분류는 바꾸지 않는다', async () => {
  const changeBoth = (root) => {
    chooseCategory('manga')(root);
    root.find((node) => node.type === 'input' && node.props.placeholder === '0 - 10').props.onChange({ target: { value: '7' } });
  };
  for (const refused of [false, true]) {
    const calls = [];
    const { TrackingEditDialog } = loadDialog({
      updateItemCategory: async (id, category) => { calls.push(['category', category]); return { item: work(), library: [] }; },
      updateTracking: async (id, patch) => {
        calls.push(['record', id, 'library_category_override' in patch]);
        if (refused) throw new Error('날짜는 날짜 하나 또는 모름 중 하나로 보내야 합니다');
        return change;
      },
    });
    await renderAndSubmit(React.createElement(TrackingEditDialog, { item: work(), record: record(), onClose() {}, onDeleted() {}, preferences }), changeBoth);
    assert.deepEqual(calls, refused ? [['record', 2, false]] : [['record', 2, false], ['category', 'manga']]);
  }
});

test('시즌 화면에서 첫 기록을 추가하면 시즌 회차 수를 총량으로 채운다', async () => {
  const calls = [];
  const { TrackingEditDialog } = loadDialog({ createSeasonTracking: async (parent, season, payload) => { calls.push([parent, season, payload.progress]); return change; } });
  await renderAndSubmit(React.createElement(TrackingEditDialog, {
    createNew: true, initialTotal: 8, parentEntryId: 1, seasonNumber: 2, record: null, onClose() {}, onDeleted() {}, preferences,
    item: work({ media_type: 'tv', progress_unit: 'episode', classification: { automatic: 'tv', override: null, effective: 'tv' } }),
  }));
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [[1, 2, { value: 0, total: 8 }]]);
});

test('기록을 추가할 때는 카테고리를 바꿨을 때만 작품 분류를 저장한다', async () => {
  for (const [chosen, sent] of [[null, []], ['manga', ['manga']]]) {
    const calls = [];
    const categories = [];
    const { TrackingEditDialog } = loadDialog({
      createPlaythrough: async (id, payload) => { calls.push([id, JSON.parse(JSON.stringify(payload))]); return { ...change, entry_id: 3 }; },
      updateItemCategory: async (id, category) => { categories.push(category); return { item: work(), library: [] }; },
    });
    await renderAndSubmit(
      React.createElement(TrackingEditDialog, { createNew: true, item: work(), record: record(), onClose() {}, onDeleted() {}, preferences }),
      chosen && chooseCategory(chosen),
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 2);
    assert.deepEqual(categories, sent);
    assert.equal('repeats' in calls[0][1], false);
    assert.equal('playthrough' in calls[0][1], false);
    assert.equal(calls[0][1].status, 'planned');
  }
});

test('자동 분류된 작품을 추가할 때는 지정 값 null을 보내 자동 분류를 따른다', async () => {
  const result = {
    source: { provider: 'yes24', id: '100', url: '' }, media_type: 'book', title: '분류된 책', original_title: null, release_year: 2026,
    images: { poster: { url: '' }, backdrop: { url: '' } }, total: null, catalog: noFacts, progress_unit: 'page',
    classification: { automatic: 'manga', basis: 'goodsType' },
  };
  const calls = [];
  const added = [];
  const summary = { id: 4, media_id: 2, slug: 'book', media_type: 'book' };
  const { AddTrackingDialog } = loadDialog({
    addToLibrary: async (payload) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      return { ...change, entry_id: 4, item: work(), library: [summary] };
    },
  });
  await renderAndSubmit(React.createElement(AddTrackingDialog, { onAdded: (entry) => added.push(entry), onClose() {}, preferences, result }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].library_category_override, null);
  assert.equal('classification' in calls[0], false);
  assert.equal('catalog' in calls[0], false);
  assert.equal('repeats' in calls[0], false);
  assert.equal('playthrough' in calls[0], false);
  assert.deepEqual(calls[0].item, {
    source: { provider: 'yes24', id: '100', url: '' }, media_type: 'book', title: '분류된 책', release_year: 2026, images: { poster: { url: '' } },
  });
  assert.deepEqual(added, [summary]);
});

test('같은 자동 분류를 직접 고정하거나 지정 분류를 자동으로 되돌리는 선택을 구분한다', async () => {
  for (const [override, chosen, expected] of [[null, 'book', 'book'], ['book', '', null]]) {
    const categories = [];
    const { TrackingEditDialog } = loadDialog({
      updateItemCategory: async (id, category) => { categories.push(category); return { item: work(), library: [] }; },
      updateTracking: async () => assert.fail('only the category changed'),
    });
    await renderAndSubmit(
      React.createElement(TrackingEditDialog, {
        item: work({ classification: { automatic: 'book', override, effective: 'book' } }), record: record(), onClose() {}, onDeleted() {}, preferences,
      }),
      chooseCategory(chosen),
    );
    assert.deepEqual(categories, [expected]);
  }
});

test('분류 미상 검색 결과의 선택 탭은 사용자 지정으로 보내며 자동 값과 섞지 않는다', async () => {
  const calls = [];
  const { AddTrackingDialog } = loadDialog({ addToLibrary: async (payload) => { calls.push(payload); return { ...change, item: work(), library: [] }; } });
  const result = { source: { provider: 'yes24', id: '100', url: '' }, media_type: 'book', title: '분류 미상', original_title: null, release_year: null,
    images: { poster: { url: '' }, backdrop: { url: '' } }, total: null, catalog: noFacts, progress_unit: 'page',
    classification: { automatic: 'book', basis: 'unknown' }, context_category: 'manga' };
  await renderAndSubmit(React.createElement(AddTrackingDialog, { onAdded() {}, onClose() {}, preferences, result }));
  assert.equal(calls[0].library_category_override, 'manga');
});

test('TV 부모 편집창은 부모 번호와 다른 대표 시즌 회차를 보여주고 번호를 보내지 않는다', async () => {
  const series = record({
    progress: { value: 300, total: 300, unit: 'episode' },
    scope: { kind: 'season_summary', playthrough: 3, season_number: null, parent_id: null, season: null, summary: { entry_id: 9, season_number: 0, playthrough: 2 } },
  });
  const calls = [];
  const { TrackingEditDialog } = loadDialog({ updateTracking: async (id, payload) => { calls.push(payload); return change; } });
  await renderAndSubmit(
    React.createElement(TrackingEditDialog, {
      item: work({ media_type: 'tv', progress_unit: 'episode', classification: { automatic: 'tv', override: null, effective: 'tv' } }),
      record: series, onClose() {}, onDeleted() {}, preferences,
    }),
    (root) => {
      assert.equal(root.find((node) => node.type === 'input' && node.props.type === 'number' && node.props.readOnly).props.value, '2');
      assert.equal(root.find((node) => node.type === 'input' && node.props.value === '시즌 0').props.readOnly, true);
      root.find((node) => node.type === 'input' && node.props.placeholder === '0 - 10').props.onChange({ target: { value: '8' } });
    },
  );
  assert.equal('playthrough' in calls[0], false);
  assert.equal('repeats' in calls[0], false);
});

