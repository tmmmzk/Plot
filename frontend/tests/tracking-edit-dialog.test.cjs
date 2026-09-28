const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const { act, create } = require('react-test-renderer');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');

const keys = loadSource('src/lib/queryKeys.ts');

function loadDialog(updateLibraryItem) {
  const passthrough = ({ children }) => React.createElement(React.Fragment, null, children);
  return loadSource('src/features/tracking/TrackingDialogs.tsx', {}, {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@tanstack/react-query': require('@tanstack/react-query'),
    '../../api/library': { updateLibraryItem },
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
    assert.equal(calls[0].patch.score, 9.5);
  } finally {
    await act(async () => renderer.unmount());
    client.clear();
  }
});
