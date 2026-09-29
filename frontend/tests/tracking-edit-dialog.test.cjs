const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const { act, create } = require('react-test-renderer');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');

const keys = loadSource('src/lib/queryKeys.ts');

function loadDialog(library) {
  const passthrough = ({ children }) => React.createElement(React.Fragment, null, children);
  return loadSource('src/features/tracking/TrackingDialogs.tsx', {}, {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@tanstack/react-query': require('@tanstack/react-query'),
    '../../api/library': typeof library === 'function' ? { updateLibraryItem: library } : library,
    '../../components/dialog/DialogFrame': { DialogFrame: passthrough },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/ui': {
      ActionButton: ({ children, loading: _loading, loadingLabel: _loadingLabel, variant: _variant, ...props }) => React.createElement('button', props, children),
      FormField: ({ children, label }) => React.createElement('label', null, label, children('field')),
      Notice: ({ children }) => React.createElement('p', null, children),
      OverflowText: ({ children }) => React.createElement('span', null, children),
    },
    '../../lib/mediaDefinitions': { getMediaTypeLabel: (type) => type, mediaTypes: [] },
    '../../lib/queryKeys': keys,
    '../../lib/trackingCache': { invalidateTrackingQueries: async () => {}, removeTrackingEntries() {} },
  });
}

test('기록 창에서 점수만 바꿔 저장하면 API에 회차 값이 가지 않는다', async () => {
  const calls = [];
  const entry = {
    id: 1, media_id: 1, title: '다시 본 영화', media_type: 'movie', library_category: 'movie',
    season_number: null, status: 'completed', progress: 1, total: 1, score: 9, progress_unit: 'item',
    // The stored repeats differs from the playthrough the read-only 회차 field shows.
    repeats: 3, playthrough: 1,
    started_on: '2026-05-01', finished_on: '2026-05-02', started_on_unknown: false, finished_on_unknown: false, notes: '',
  };
  const { TrackingEditDialog } = loadDialog(async (id, patch) => {
    calls.push({ id, patch: JSON.parse(JSON.stringify(patch)) });
    return { ...entry, ...patch };
  });
  const client = new QueryClient();
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(QueryClientProvider, { client },
      React.createElement(TrackingEditDialog, {
        entry, onClose() {}, onDeleted() {}, preferences: { locale: 'ko-KR', set_finished_on_complete: true, set_started_on_progress: true },
      })));
  });
  try {
    const score = renderer.root.find((node) => node.type === 'input' && node.props.placeholder === '0 - 10');
    await act(async () => score.props.onChange({ target: { value: '9.5' } }));
    await act(async () => renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }));

    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, 1);
    assert.equal('repeats' in calls[0].patch, false);
    // The category it opened with is not the user's choice either, so it stays out as well.
    assert.equal('library_category' in calls[0].patch, false);
    assert.equal(calls[0].patch.score, 9.5);
  } finally {
    await act(async () => renderer.unmount());
    client.clear();
  }
});

const preferences = { locale: 'ko-KR', set_finished_on_complete: true, set_started_on_progress: true };
const recordedBook = {
  id: 2, media_id: 2, title: '다시 읽은 책', media_type: 'book', library_category: 'book',
  season_number: null, status: 'completed', progress: 300, total: 300, score: null, progress_unit: 'page',
  repeats: 1, playthrough: 1, started_on: null, finished_on: null, started_on_unknown: false, finished_on_unknown: false, notes: '',
};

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

test('기록 창에서 카테고리를 바꿔 저장하면 바꾼 카테고리를 보낸다', async () => {
  const calls = [];
  const { TrackingEditDialog } = loadDialog(async (id, patch) => {
    calls.push(JSON.parse(JSON.stringify(patch)));
    return { ...recordedBook, ...patch };
  });
  await renderAndSubmit(
    React.createElement(TrackingEditDialog, { entry: recordedBook, onClose() {}, onDeleted() {}, preferences }),
    chooseCategory('manga'),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].library_category, 'manga');
});

test('기록을 추가할 때는 카테고리를 바꿨을 때만 보낸다', async () => {
  for (const [chosen, sent] of [[null, undefined], ['manga', 'manga']]) {
    const calls = [];
    const { TrackingEditDialog } = loadDialog({
      createLibraryTracking: async (id, payload) => {
        calls.push(JSON.parse(JSON.stringify(payload)));
        return { ...recordedBook, id: 3, playthrough: 2 };
      },
    });
    await renderAndSubmit(
      React.createElement(TrackingEditDialog, { createNew: true, entry: recordedBook, onClose() {}, onDeleted() {}, preferences }),
      chosen && chooseCategory(chosen),
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].library_category, sent);
  }
});

test('라이브러리에 추가할 때는 서버가 분류할 카테고리와 다를 때만 카테고리를 보낸다', async () => {
  const searched = {
    provider_key: 'yes24', provider_id: '100', media_type: 'book', title: '분류된 책', subtitle: '', year: 2026,
    poster_url: '', external_url: '', total: null, raw: {},
  };
  const cases = [
    // Classified by the provider: the server reaches the same category from the metadata.
    [{ ...searched, library_category: 'manga', classification_basis: 'provider', metadata: { library_category: 'manga' } }, undefined],
    // Not classified, so the search screen filled in the tab the user searched from.
    [{ ...searched, library_category: 'manga', classification_basis: 'unknown', metadata: { library_category: '' } }, 'manga'],
  ];
  for (const [result, sent] of cases) {
    const calls = [];
    const { AddTrackingDialog } = loadDialog({
      addToLibrary: async (payload) => {
        calls.push(JSON.parse(JSON.stringify(payload)));
        return { ...recordedBook, id: 4 };
      },
    });
    await renderAndSubmit(React.createElement(AddTrackingDialog, { onAdded() {}, onClose() {}, preferences, result }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].library_category, sent);
    assert.equal(calls[0].title, '분류된 책');
  }
});
