const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

test('removing a focused poster focuses the next, previous, or empty list', () => {
  const document = { activeElement: null };
  let renderer;
  const nodes = new Map();
  const nodeFor = label => {
    if (!nodes.has(label)) nodes.set(label, { focus() { document.activeElement = this; } });
    return nodes.get(label);
  };
  const pile = {
    scrollLeft: 0, scrollWidth: 300, clientWidth: 300,
    focus() { document.activeElement = this; },
    querySelectorAll() {
      return renderer.root.findAllByType('button')
        .filter(button => !button.props.disabled)
        .map(button => nodeFor(button.props['aria-label']));
    },
  };
  const { AuthPosterSelectionPile } = loadSource('src/features/settings/admin/AuthPosterSettings.tsx', {
    document,
    ResizeObserver: class { observe() {} disconnect() {} },
  }, {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../../components/scroll/useDragScroll': { useDragScroll: () => ({ dragging: false, dragProps: {} }) },
    '../../../components/ui': { Tooltip: ({ children }) => children({}) },
    '../../../lib/leavingItems': loadSource('src/lib/leavingItems.ts', {}, { react: React }),
  });
  function Harness() {
    const [posters, setPosters] = React.useState([1, 2, 3].map(tmdb_id => ({
      tmdb_id, media_type: 'movie', title: String(tmdb_id), image_url: '',
    })));
    return React.createElement(AuthPosterSelectionPile, {
      posters, onRemove: poster => setPosters(items => items.filter(item => item !== poster)),
    });
  }
  act(() => {
    renderer = create(React.createElement(Harness), {
      createNodeMock: element => element.type === 'ul' ? pile : null,
    });
  });
  const remove = id => {
    const label = `${id} (영화) 선택 해제`;
    const target = nodeFor(label);
    document.activeElement = target;
    act(() => renderer.root.findAllByType('button')
      .find(button => button.props['aria-label'] === label)
      .props.onClick({ currentTarget: target }));
  };
  try {
    remove(2);
    assert.equal(document.activeElement, nodeFor('3 (영화) 선택 해제'));
    remove(3);
    assert.equal(document.activeElement, nodeFor('1 (영화) 선택 해제'));
    remove(1);
    assert.equal(document.activeElement, pile);
  } finally {
    act(() => renderer.unmount());
  }
});
