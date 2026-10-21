const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const { act, create } = require('react-test-renderer');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');

// The popover opens a frame after it mounts; the test has no frames, so it opens at once.
const browser = {
  window: { requestAnimationFrame: (callback) => { callback(); return 1; }, cancelAnimationFrame() {} },
  document: { addEventListener() {}, removeEventListener() {} },
};

function loadCard(updateTracking) {
  return loadSource('src/features/detail/PersonalScoreCard.tsx', browser, {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@number-flow/react': { default: ({ value }) => React.createElement('number-flow', null, value.toFixed(1)) },
    '@tanstack/react-query': require('@tanstack/react-query'),
    '../../api/library': { updateTracking },
    '../../components/ui': {
      IconButton: ({ children, label, ...props }) => React.createElement('button', { ...props, 'aria-label': label }, children),
      Notice: ({ children }) => React.createElement('p', null, children),
    },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../lib/numberFlow': { numberFlowOpacityTiming: {}, numberFlowTransformTiming: {} },
    '../../lib/trackingCache': { applyTrackingChange: async () => {} },
  }).PersonalScoreCard;
}

// The latest record of a film watched once and scored 7.
const watched = {
  id: 4, status: 'completed', score: 7, notes: '', created_at: '', updated_at: '',
  scope: { kind: 'work', playthrough: 1, season_number: null, parent_id: null, season: null, summary: null },
  progress: { value: 1, total: 1, unit: 'item' }, dates: { started: null, finished: null },
};
const change = { media_id: 2, entry_id: 4, trackings: [], library: [], synced_season_count: 0 };
// Ten stars across 200px: each half star is 10px wide.
const starsBox = { left: 0, width: 200 };

async function openCard(record = watched) {
  const saves = [];
  const PersonalScoreCard = loadCard(async (id, patch) => { saves.push({ id, patch: JSON.parse(JSON.stringify(patch)) }); return change; });
  const client = new QueryClient();
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(QueryClientProvider, { client }, React.createElement(PersonalScoreCard, { record })), {
      createNodeMock: () => ({ focus() {}, contains: () => true }),
    });
  });
  const root = renderer.root;
  const card = () => root.find((node) => node.type === 'button' && node.props['aria-haspopup'] === 'dialog');
  await act(async () => card().props.onClick());
  const stars = () => root.find((node) => node.props.role === 'slider');
  const button = (label) => root.findAll((node) => node.type === 'button' && node.props['aria-label'] === label)[0];
  // Compared as a flag: a failed assertion on a test node would print the whole rendered tree.
  const has = (label) => button(label) !== undefined;
  return {
    saves,
    card,
    has,
    shownValue: () => card().findAllByType('number-flow')[0]?.props.children ?? '-',
    isOpen: () => card().props['aria-expanded'],
    // A press of the primary button at x pixels from the stars' left edge.
    press: (x, button = 0) => act(async () => stars().props.onPointerDown({
      button, clientX: x, pointerId: 1, currentTarget: { getBoundingClientRect: () => starsBox, setPointerCapture() {} },
    })),
    click: (label) => act(async () => button(label).props.onClick()),
    done: async () => { await act(async () => renderer.unmount()); client.clear(); },
  };
}

test('별을 누르면 점수만 고르고, 저장 버튼을 눌러야 한 번 저장한다', async () => {
  const view = await openCard();
  try {
    await view.press(170);
    await view.press(95);
    assert.equal(view.saves.length, 0);
    assert.equal(view.shownValue(), '5.0');
    assert.equal(view.isOpen(), true);

    await view.click('점수 저장');
    assert.deepEqual(view.saves, [{ id: 4, patch: { score: 5 } }]);
    assert.equal(view.isOpen(), false);
  } finally {
    await view.done();
  }
});

test('지금과 같은 점수를 저장하면 요청 없이 닫는다', async () => {
  const view = await openCard();
  try {
    await view.press(135);
    await view.click('점수 저장');
    assert.equal(view.saves.length, 0);
    assert.equal(view.isOpen(), false);
  } finally {
    await view.done();
  }
});

test('고른 점수가 없을 때 지우기를 누르면 점수를 비운다', async () => {
  const view = await openCard();
  try {
    assert.equal(view.has('점수 저장'), false);
    await view.click('점수 지우기');
    assert.deepEqual(view.saves, [{ id: 4, patch: { score: null } }]);
  } finally {
    await view.done();
  }
});

test('오른쪽 버튼으로 누른 별은 점수를 고르지 않는다', async () => {
  const view = await openCard();
  try {
    await view.press(95, 2);
    assert.equal(view.has('점수 저장'), false);
    assert.equal(view.shownValue(), '7.0');
  } finally {
    await view.done();
  }
});
