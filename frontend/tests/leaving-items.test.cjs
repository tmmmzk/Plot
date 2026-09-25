const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

const { useLeavingItems } = loadSource('src/lib/leavingItems.ts', {}, { react: React });

function renderLeavingItems(initial) {
  const api = {};
  function Harness() {
    const [items, setItems] = React.useState(initial);
    const [entries, finish] = useLeavingItems(items, (item) => item);
    Object.assign(api, { entries, finish, setItems });
    return null;
  }
  let renderer;
  act(() => { renderer = create(React.createElement(Harness)); });
  const snapshot = () => api.entries.map(({ item, leaving }) => (leaving ? `${item}(leaving)` : item));
  const entering = () => api.entries.filter((entry) => entry.entering && !entry.leaving).map((entry) => entry.item);
  return {
    snapshot,
    entering,
    set: (items) => act(() => api.setItems(items)),
    finish: (key) => act(() => api.finish(key)),
    unmount: () => act(() => renderer.unmount()),
  };
}

test('나가는 항목은 원래 자리에 남았다가 finish 후에 빠진다', () => {
  const view = renderLeavingItems(['a', 'b', 'c']);
  try {
    view.set(['a', 'c']);
    assert.deepEqual(view.snapshot(), ['a', 'b(leaving)', 'c']);
    view.set(['a', 'c', 'd']);
    assert.deepEqual(view.snapshot(), ['a', 'b(leaving)', 'c', 'd']);
    view.finish('b');
    assert.deepEqual(view.snapshot(), ['a', 'c', 'd']);
  } finally {
    view.unmount();
  }
});

test('나가는 중에 다시 추가된 항목은 남고, 늦게 온 finish는 무시된다', () => {
  const view = renderLeavingItems(['a', 'b']);
  try {
    view.set(['a']);
    assert.deepEqual(view.snapshot(), ['a', 'b(leaving)']);
    view.set(['a', 'b']);
    assert.deepEqual(view.snapshot(), ['a', 'b']);
    view.finish('b');
    assert.deepEqual(view.snapshot(), ['a', 'b']);
  } finally {
    view.unmount();
  }
});

test('처음부터 있던 항목은 들어오는 애니메이션 대상이 아니고, 이후 추가된 항목만 대상이다', () => {
  const view = renderLeavingItems(['a', 'b']);
  try {
    assert.deepEqual(view.entering(), []);
    view.set(['a', 'b', 'c']);
    assert.deepEqual(view.entering(), ['c']);
    view.set(['a', 'c']);
    assert.deepEqual(view.entering(), ['c']);
    view.set(['a', 'b', 'c']);
    assert.deepEqual(view.entering(), ['b', 'c']);
  } finally {
    view.unmount();
  }
});
