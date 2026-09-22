const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

function setup(overflow = false, clipped = true) {
  const timers = new Map();
  const listeners = new Map();
  let timerId = 0;
  const window = {
    innerWidth: 1000, innerHeight: 800,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener() {}, removeEventListener() {},
  };
  const document = { body: {}, addEventListener() {}, removeEventListener() {} };
  const parent = {
    matches: () => false,
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const element = {
    scrollWidth: clipped ? 200 : 100, clientWidth: 100, scrollHeight: 20, clientHeight: 20,
    closest: () => parent,
    getBoundingClientRect: () => ({ left: 100, top: 100, bottom: 120, width: 100, height: 20 }),
  };
  const imports = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-dom': { createPortal: node => node },
  };
  const { Tooltip } = loadSource('src/components/ui/Tooltip.tsx', { window, document }, imports);
  const { OverflowText } = loadSource('src/components/ui/OverflowText.tsx', {}, {
    ...imports, './Tooltip': { Tooltip },
  });
  let renderer;
  act(() => {
    renderer = create(overflow
      ? React.createElement(OverflowText, { focusParent: true, tooltip: 'Full title' }, 'Full title')
      : React.createElement(Tooltip, { content: 'Date' }, props => React.createElement('button', props, 'Trigger')),
    { createNodeMock: () => element });
  });
  return {
    focus(keyboard) {
      parent.matches = () => keyboard;
      act(() => {
        const event = { currentTarget: parent };
        if (overflow) listeners.get('focus')(event);
        else renderer.root.findByType('button').props.onFocus(event);
      });
    },
    pointer(name, pointerType = 'mouse') {
      act(() => {
        if (overflow && name === 'onPointerDown') listeners.get('pointerdown')();
        else renderer.root.findByType(overflow ? 'span' : 'button').props[name]({ pointerType });
      });
    },
    flush() {
      act(() => { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); });
    },
    open() {
      return renderer.root.findAll(node => node.props.role === 'tooltip' && !node.props.className.includes('isClosing')).length > 0;
    },
    close() { act(() => renderer.unmount()); },
  };
}

test('overflow text stays silent when its content fits', () => {
  const h = setup(true, false);
  try {
    h.pointer('onPointerEnter');
    h.flush();
    assert.equal(h.open(), false);
  } finally { h.close(); }
});

for (const overflow of [false, true]) {
  test(`${overflow ? 'parent-focused overflow text' : 'tooltip'} distinguishes pointer and keyboard focus`, () => {
    const h = setup(overflow);
    try {
      h.pointer('onPointerEnter');
      h.pointer('onPointerDown');
      h.focus(false);
      h.flush();
      assert.equal(h.open(), false, 'click must cancel pending hover and not open on focus');
      h.pointer('onPointerLeave');
      h.pointer('onPointerEnter');
      h.flush();
      assert.equal(h.open(), true, 'hover still opens');
      h.pointer('onPointerDown');
      assert.equal(h.open(), false, 'click dismisses an open tooltip');
      h.focus(true);
      assert.equal(h.open(), true, 'keyboard focus opens immediately');
      h.pointer('onPointerDown', 'touch');
      h.focus(false);
      h.pointer('onPointerEnter', 'touch');
      h.flush();
      assert.equal(h.open(), false, 'touch must not open a hover tooltip');
    } finally { h.close(); }
  });
}
