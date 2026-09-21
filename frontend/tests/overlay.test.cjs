const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

const { acquireBodyScrollLock, trapOverlayTab } = loadSource('src/lib/overlay.ts');

test('중첩 오버레이는 마지막 잠금이 해제될 때 원래 스크롤을 복원한다', () => {
  const ownerDocument = { body: { style: { overflow: 'auto' } } };
  const releaseMenu = acquireBodyScrollLock(ownerDocument);
  const releaseDialog = acquireBodyScrollLock(ownerDocument);

  assert.equal(ownerDocument.body.style.overflow, 'hidden');
  releaseMenu();
  assert.equal(ownerDocument.body.style.overflow, 'hidden');
  releaseMenu();
  assert.equal(ownerDocument.body.style.overflow, 'hidden');
  releaseDialog();
  assert.equal(ownerDocument.body.style.overflow, 'auto');
});

test('오버레이의 Tab 이동은 처음과 끝에서 내부 요소로 순환한다', () => {
  const focused = [];
  const first = { focus: () => focused.push('first'), getAttribute: () => null, getClientRects: () => [1] };
  const last = { focus: () => focused.push('last'), getAttribute: () => null, getClientRects: () => [1] };
  const ownerDocument = { activeElement: last };
  const container = {
    ownerDocument,
    querySelectorAll: () => [first, last],
    focus: () => focused.push('container')
  };
  let prevented = false;

  trapOverlayTab(container, { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(focused, ['first']);

  ownerDocument.activeElement = first;
  trapOverlayTab(container, { key: 'Tab', shiftKey: true, preventDefault: () => {} });
  assert.deepEqual(focused, ['first', 'last']);
});
