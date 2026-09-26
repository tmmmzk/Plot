const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

class FakeElement {}

function loadDialogModules() {
  const globals = {
    document: { activeElement: null, body: { classList: { add() {}, remove() {} }, style: { overflow: '' } } },
    window: {
      setTimeout: (...args) => setTimeout(...args),
      clearTimeout: id => clearTimeout(id),
      matchMedia: () => ({ matches: true }),
      requestAnimationFrame: () => 0,
      cancelAnimationFrame() {}
    },
    HTMLElement: FakeElement,
    Element: FakeElement,
    Node: FakeElement
  };
  const reactImports = { react: React, 'react/jsx-runtime': jsxRuntime, 'react-dom': { createPortal: node => node } };
  const overlay = loadSource('src/lib/overlay.ts', globals);
  const context = loadSource('src/components/dialog/dialogPresenceContext.ts', globals, { ...reactImports, '../../lib/overlay': overlay });
  const presence = loadSource('src/components/dialog/DialogPresence.tsx', globals, { ...reactImports, './dialogPresenceContext': context });
  return { context, presence };
}

const backdrops = renderer => renderer.root.findAll(node => node.type === 'div' && String(node.props.className).includes('modalBackdrop'));

function withTimers(run) {
  return () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      run();
    } finally {
      mock.timers.reset();
    }
  };
}

function presenceHarness() {
  const { context, presence } = loadDialogModules();
  const Probe = ({ name }) => {
    const state = React.useContext(context.DialogPresenceContext);
    return React.createElement('probe', { name, leaving: state.leaving });
  };
  const view = child => React.createElement(presence.DialogPresence, null, child);
  const probe = (key, name) => React.createElement(Probe, { key, name });
  let renderer;
  act(() => { renderer = create(view(probe('a-1', 'a'))); });
  const probes = () => renderer.root.findAllByType('probe').map(node => [node.props.name, node.props.leaving]);
  return { renderer, view, probe, probes };
}

test('닫힌 다이얼로그는 닫힘 모션 동안 남아 있다가 사라진다', withTimers(() => {
  const { renderer, view, probes } = presenceHarness();
  assert.deepEqual(probes(), [['a', null]]);

  act(() => renderer.update(view(null)));
  assert.deepEqual(probes(), [['a', 'close']]);
  assert.match(backdrops(renderer)[0].props.className, /closing/);

  act(() => mock.timers.tick(179));
  assert.deepEqual(probes(), [['a', 'close']]);
  act(() => mock.timers.tick(1));
  assert.equal(renderer.toJSON(), null);
}));

test('다른 다이얼로그로 바뀌면 배경은 그대로 두고 이전 패널이 나간 뒤에 연다', withTimers(() => {
  const { renderer, view, probe, probes } = presenceHarness();

  act(() => renderer.update(view(probe('b-2', 'b'))));
  assert.deepEqual(probes(), [['a', 'swap']]);
  assert.doesNotMatch(backdrops(renderer)[0].props.className, /closing/);

  act(() => mock.timers.tick(100));
  assert.deepEqual(probes(), [['b', null]]);
  assert.equal(backdrops(renderer).length, 1);
}));

test('닫히는 중에 다시 열면 교체로 바뀌고 새로 마운트한다', withTimers(() => {
  const { renderer, view, probe, probes } = presenceHarness();

  act(() => renderer.update(view(null)));
  act(() => mock.timers.tick(50));
  act(() => renderer.update(view(probe('a-2', 'a again'))));
  assert.deepEqual(probes(), [['a', 'swap']]);
  assert.doesNotMatch(backdrops(renderer)[0].props.className, /closing/);

  act(() => mock.timers.tick(100));
  assert.deepEqual(probes(), [['a again', null]]);
}));

test('같은 key의 다이얼로그는 닫지 않고 새 props로 갱신한다', withTimers(() => {
  const { renderer, view, probe, probes } = presenceHarness();

  act(() => renderer.update(view(probe('a-1', 'a updated'))));
  assert.deepEqual(probes(), [['a updated', null]]);
}));
