const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

class FakeElement {}

function loadDialogModules({ reducedMotion = true } = {}) {
  const globals = {
    document: { activeElement: null, body: { classList: { add() {}, remove() {} }, style: { overflow: '' } } },
    window: {
      setTimeout: (...args) => setTimeout(...args),
      clearTimeout: id => clearTimeout(id),
      matchMedia: () => ({ matches: reducedMotion }),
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
  const ui = {
    ActionButton: ({ children, onClick }) => React.createElement('button', { onClick }, children),
    IconButton: ({ disabled, label, onClick }) => React.createElement('button', { 'aria-label': label, disabled, onClick }),
    Notice: () => null
  };
  const destructive = loadSource('src/components/dialog/DestructiveActionConfirm.tsx', globals, { ...reactImports, '../ui': ui });
  const confirm = loadSource('src/components/dialog/DialogConfirm.tsx', globals, {
    ...reactImports,
    '../../lib/overlay': overlay,
    './DestructiveActionConfirm': destructive
  });
  const frame = loadSource('src/components/dialog/DialogFrame.tsx', globals, {
    ...reactImports,
    '@fortawesome/free-solid-svg-icons': {},
    '../ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../ui': ui,
    '../../lib/overlay': overlay,
    './DialogConfirm': confirm,
    './dialogPresenceContext': context
  });
  return { context, presence, frame };
}

function fakePanel() {
  return {
    inert: false,
    focused: 0,
    focus() { this.focused += 1; },
    querySelector: () => null,
    contains: () => true,
    toggleAttribute(name, on) { this[name] = on; }
  };
}

const buttonNamed = (renderer, name) => renderer.root.find(node => node.type === 'button' && node.props.children === name);
const closeButton = renderer => renderer.root.find(node => node.type === 'button' && node.props['aria-label'] === '닫기');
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

test('key 없이 다른 컴포넌트로 바뀌어도 이전 다이얼로그를 내보낸 뒤 연다', withTimers(() => {
  const { presence } = loadDialogModules();
  const First = () => React.createElement('probe', { name: 'first' });
  const Second = () => React.createElement('probe', { name: 'second' });
  const view = child => React.createElement(presence.DialogPresence, null, child);
  let renderer;
  act(() => { renderer = create(view(React.createElement(First))); });
  act(() => renderer.update(view(React.createElement(Second))));
  assert.deepEqual(renderer.root.findAllByType('probe').map(node => node.props.name), ['first']);
  act(() => mock.timers.tick(100));
  assert.deepEqual(renderer.root.findAllByType('probe').map(node => node.props.name), ['second']);
}));

test('같은 key로 다시 열면 이전 상태를 이어받지 않고 새로 마운트한다', withTimers(() => {
  const { presence } = loadDialogModules();
  let mounts = 0;
  const Form = () => {
    React.useState(() => { mounts += 1; });
    return React.createElement('probe', { name: 'form' });
  };
  const view = child => React.createElement(presence.DialogPresence, null, child);
  let renderer;
  act(() => { renderer = create(view(React.createElement(Form, { key: 'form' }))); });
  act(() => renderer.update(view(null)));
  act(() => mock.timers.tick(180));
  act(() => renderer.update(view(React.createElement(Form, { key: 'form' }))));
  assert.equal(mounts, 2, '닫힌 뒤 다시 열면 새로 마운트한다');

  act(() => renderer.update(view(null)));
  act(() => mock.timers.tick(50));
  act(() => renderer.update(view(React.createElement(Form, { key: 'form' }))));
  act(() => mock.timers.tick(100));
  assert.equal(mounts, 3, '닫히는 중에 다시 열어도 새로 마운트한다');
}));

test('다이얼로그가 정한 배경 클래스를 닫히는 동안에도 유지한다', withTimers(() => {
  const { context, presence } = loadDialogModules();
  const Sheet = () => {
    const state = React.useContext(context.DialogPresenceContext);
    React.useLayoutEffect(() => { if (!state.leaving) state.setBackdropClassName('sheetBackdrop'); }, [state]);
    return React.createElement('probe', { name: 'sheet' });
  };
  const view = child => React.createElement(presence.DialogPresence, null, child);
  let renderer;
  act(() => { renderer = create(view(React.createElement(Sheet))); });
  assert.match(backdrops(renderer)[0].props.className, /sheetBackdrop/);
  act(() => renderer.update(view(null)));
  assert.match(backdrops(renderer)[0].props.className, /sheetBackdrop.*closing|closing.*sheetBackdrop/);
}));

test('단계 전환 모션은 제목이 아니라 stage가 바뀔 때만 나온다', () => {
  const { context, frame } = loadDialogModules({ reducedMotion: false });
  const panel = { ...fakePanel(), offsetWidth: 0, classList: new Set() };
  panel.classList.remove = panel.classList.delete;
  const presenceValue = { leaving: null, setBackdropClassName() {}, setBackdropRequest() {} };
  const view = props => React.createElement(context.DialogPresenceContext.Provider, { value: presenceValue },
    React.createElement(frame.DialogFrame, { onClose() {}, ...props }, React.createElement('input')));
  let renderer;
  act(() => { renderer = create(view({ stage: 'details', title: '인물' }), { createNodeMock: () => panel }); });
  assert.equal(panel.classList.has('stageTransitioning'), false, '처음 열 때는 패널 등장 모션만 쓴다');

  act(() => renderer.update(view({ stage: 'details', title: '홍길동' })));
  assert.equal(panel.classList.has('stageTransitioning'), false, '불러온 뒤 제목만 바뀌면 전환이 아니다');

  act(() => renderer.update(view({ stage: 'crop', title: '홍길동' })));
  assert.equal(panel.classList.has('stageTransitioning'), true, '제목이 같아도 단계가 바뀌면 전환한다');
});

test('compact 크기는 패널 클래스로 정하고 다이얼로그 클래스를 빌리지 않는다', () => {
  const { context, frame } = loadDialogModules();
  const presenceValue = { leaving: null, setBackdropClassName() {}, setBackdropRequest() {} };
  let renderer;
  act(() => {
    renderer = create(React.createElement(context.DialogPresenceContext.Provider, { value: presenceValue },
      React.createElement(frame.DialogFrame, { onClose() {}, size: 'compact', title: '리스트 삭제' })), { createNodeMock: () => fakePanel() });
  });
  assert.equal(renderer.root.find(node => node.type === 'section').props.className, 'dialogPanel dialogCompact');
});

function frameHarness({ dirty = false, closeDisabled = false, leaving = null } = {}) {
  const { context, frame } = loadDialogModules();
  const onClose = mock.fn();
  const backdrop = { request: null };
  const panels = [];
  const nodeMock = { createNodeMock: element => element.type === 'section' ? panels[panels.push(fakePanel()) - 1] : null };
  const presenceValue = { leaving, setBackdropClassName() {}, setBackdropRequest: request => { backdrop.request = request; } };
  let renderer;
  act(() => {
    renderer = create(React.createElement(context.DialogPresenceContext.Provider, { value: presenceValue },
      React.createElement(frame.DialogFrame, { className: 'testDialog', closeDisabled, dirty, onClose, title: '리스트 수정' },
        React.createElement('input', { value: '제목' }))), nodeMock);
  });
  const panel = () => renderer.root.find(node => node.type === 'section' && node.props.role === 'dialog');
  const confirmOpen = () => renderer.root.findAll(node => node.type === 'section' && node.props.role === 'alertdialog').length === 1;
  return { renderer, onClose, backdrop, panel, panels, confirmOpen };
}

test('DialogPresence 밖의 DialogFrame은 조용히 깨지지 않고 바로 오류를 낸다', () => {
  const { frame } = loadDialogModules();
  const original = console.error;
  console.error = () => {};
  try {
    assert.throws(() => act(() => {
      create(React.createElement(frame.DialogFrame, { className: 'testDialog', onClose() {}, title: '제목' }));
    }), /DialogPresence/);
  } finally {
    console.error = original;
  }
});

test('변경이 없으면 닫기 요청을 바로 부모에게 넘긴다', withTimers(() => {
  const { renderer, onClose, confirmOpen } = frameHarness();
  act(() => closeButton(renderer).props.onClick());
  assert.equal(onClose.mock.callCount(), 1);
  assert.equal(confirmOpen(), false);
}));

test('변경이 있으면 닫기 전에 확인하고, 저장하지 않고 닫기를 고르면 닫는다', withTimers(() => {
  const { renderer, onClose, confirmOpen } = frameHarness({ dirty: true });
  act(() => closeButton(renderer).props.onClick());
  assert.equal(onClose.mock.callCount(), 0);
  assert.equal(confirmOpen(), true);
  assert.equal(renderer.root.findAllByType('input').length, 1, '확인하는 동안 입력 내용은 그대로 남는다');

  act(() => buttonNamed(renderer, '닫기').props.onClick());
  assert.equal(onClose.mock.callCount(), 1);
}));

test('계속 편집하면 확인창만 닫히고 다이얼로그 입력 차단이 풀린다', withTimers(() => {
  const { renderer, onClose, panels, confirmOpen } = frameHarness({ dirty: true });
  act(() => closeButton(renderer).props.onClick());
  assert.equal(panels[0].inert, true, '확인창이 떠 있는 동안 아래 다이얼로그는 입력을 막는다');

  act(() => buttonNamed(renderer, '계속 편집').props.onClick());
  assert.match(backdrops(renderer)[0].props.className, /closing/);
  act(() => mock.timers.tick(180));
  assert.equal(confirmOpen(), false);
  assert.equal(onClose.mock.callCount(), 0);
  assert.equal(panels[0].inert, false);
}));

test('계속 편집 직후 다시 닫으려 하면 새 확인창이 포커스를 받는다', withTimers(() => {
  const { renderer, onClose, panels, confirmOpen } = frameHarness({ dirty: true });
  act(() => closeButton(renderer).props.onClick());
  act(() => buttonNamed(renderer, '계속 편집').props.onClick());
  act(() => mock.timers.tick(50));
  act(() => closeButton(renderer).props.onClick());

  assert.equal(confirmOpen(), true);
  assert.equal(panels.length, 3, '닫히던 확인창 대신 새 확인창을 마운트한다');
  assert.equal(panels[2].focused, 1);
  assert.equal(panels[0].inert, true);
  act(() => mock.timers.tick(180));
  assert.equal(confirmOpen(), true, '이전 확인창의 닫힘 타이머가 새 확인창을 닫지 않는다');
  assert.equal(onClose.mock.callCount(), 0);
}));

test('Esc, 배경 클릭, data-dialog-close 버튼도 같은 확인을 거친다', withTimers(() => {
  for (const trigger of ['escape', 'backdrop', 'cancel']) {
    const { renderer, onClose, backdrop, panel, confirmOpen } = frameHarness({ dirty: true });
    act(() => {
      if (trigger === 'escape') {
        const target = new FakeElement();
        panel().props.onKeyDown({ key: 'Escape', target, preventDefault() {}, stopPropagation() {} });
      } else if (trigger === 'backdrop') {
        backdrop.request();
      } else {
        const target = Object.assign(new FakeElement(), { closest: selector => selector === '[data-dialog-close]' });
        panel().props.onClick({ target });
      }
    });
    assert.equal(confirmOpen(), true, trigger);
    assert.equal(onClose.mock.callCount(), 0, trigger);
  }
}));

test('저장 중이거나 나가는 중인 다이얼로그는 닫기 요청을 무시한다', withTimers(() => {
  for (const options of [{ dirty: true, closeDisabled: true }, { leaving: 'swap' }, { dirty: true, leaving: 'close' }]) {
    const { renderer, onClose, backdrop, confirmOpen } = frameHarness(options);
    act(() => closeButton(renderer).props.onClick());
    assert.equal(onClose.mock.callCount(), 0);
    assert.equal(confirmOpen(), false);
    if (options.leaving) assert.equal(backdrop.request, null, '나가는 다이얼로그는 배경 클릭을 받지 않는다');
  }
}));

function questionHarness() {
  const { context, frame } = loadDialogModules();
  const onClose = mock.fn();
  const panels = [];
  const nodeMock = { createNodeMock: element => element.type === 'section' ? panels[panels.push(fakePanel()) - 1] : null };
  const presenceValue = { leaving: null, setBackdropClassName() {}, setBackdropRequest() {} };
  const view = question => React.createElement(context.DialogPresenceContext.Provider, { value: presenceValue },
    React.createElement(frame.DialogFrame, { className: 'testDialog', onClose, question, title: '에피소드 추적' },
      React.createElement('input', { value: '기록' })));
  let renderer;
  act(() => { renderer = create(view(null), nodeMock); });
  const questionPanel = () => renderer.root.findAll(node => node.type === 'section' && node.props.role === 'alertdialog')[0];
  return { renderer, view, onClose, panels, questionPanel };
}

const deleteQuestion = (overrides = {}) => ({
  confirmLabel: '시청 기록 삭제', description: '시청 기록을 삭제합니다.', title: '시청 기록 삭제',
  onCancel() {}, onConfirm() {}, ...overrides
});

test('다이얼로그가 묻는 질문은 위에 한 겹 뜨고, 질문이 사라지면 닫힘 모션 뒤에 치운다', withTimers(() => {
  const { renderer, view, onClose, panels, questionPanel } = questionHarness();
  act(() => renderer.update(view(deleteQuestion())));
  assert.ok(questionPanel());
  assert.equal(panels[0].inert, true, '질문이 떠 있는 동안 아래 다이얼로그는 입력을 막는다');
  assert.equal(renderer.root.findAllByType('input').length, 1, '다이얼로그 내용은 그대로 남는다');
  act(() => closeButton(renderer).props.onClick());
  assert.equal(onClose.mock.callCount(), 0, '질문이 떠 있는 동안 다이얼로그를 닫지 않는다');

  act(() => renderer.update(view(null)));
  assert.match(backdrops(renderer)[0].props.className, /closing/);
  assert.equal(panels[0].inert, false);
  act(() => mock.timers.tick(180));
  assert.equal(questionPanel(), undefined);
}));

test('실행 중인 질문은 Esc와 바깥 클릭으로 취소되지 않는다', withTimers(() => {
  const { renderer, view, questionPanel } = questionHarness();
  const onCancel = mock.fn();
  act(() => renderer.update(view(deleteQuestion({ loading: true, onCancel }))));
  act(() => questionPanel().props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
  const backdrop = backdrops(renderer)[0];
  act(() => backdrop.props.onMouseDown({ target: 1, currentTarget: 1, preventDefault() {} }));
  assert.equal(onCancel.mock.callCount(), 0);

  act(() => renderer.update(view(deleteQuestion({ onCancel }))));
  act(() => questionPanel().props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
  assert.equal(onCancel.mock.callCount(), 1);
}));

test('질문이 닫히는 중에 다시 물으면 새 질문을 마운트한다', withTimers(() => {
  const { renderer, view, panels } = questionHarness();
  act(() => renderer.update(view(deleteQuestion())));
  act(() => renderer.update(view(null)));
  act(() => mock.timers.tick(50));
  act(() => renderer.update(view(deleteQuestion({ title: '활동 기록 삭제' }))));
  assert.equal(panels.length, 3);
  assert.equal(panels[2].focused, 1);
  act(() => mock.timers.tick(180));
  assert.equal(renderer.root.findAll(node => node.props.role === 'alertdialog').length, 1, '이전 질문의 타이머가 새 질문을 치우지 않는다');
}));

test('리스트 정보의 변경 여부는 마지막으로 저장된 값과 비교한다', () => {
  const changes = loadSource('src/features/lists/listMetadataChanges.ts');
  const { describeUnsavedListMetadata } = changes;
  // Copy out of the module's realm so deepEqual compares plain arrays.
  const unsavedListMetadataFields = (...args) => [...changes.unsavedListMetadataFields(...args)];
  const keep = { kind: 'keep' };
  const draft = (title, description = '', extra = {}) => ({ title, description, cover: keep, pendingCover: false, ...extra });

  assert.deepEqual(unsavedListMetadataFields(undefined, draft('  ', ' ')), [], '빈 새 리스트는 닫아도 잃는 것이 없다');
  assert.deepEqual(unsavedListMetadataFields(undefined, draft('주말')), ['title']);
  assert.equal(describeUnsavedListMetadata(['title'], true), '작성한 리스트 정보는 저장되지 않습니다.');

  const saved = { title: '주말에 볼 것', description: '토요일 밤' };
  assert.deepEqual(unsavedListMetadataFields(saved, draft('주말에 볼 것 ', '토요일 밤')), [], '앞뒤 공백만 다르면 변경이 아니다');
  assert.deepEqual(unsavedListMetadataFields(saved, draft('주말', '일요일')), ['title', 'description']);
  assert.deepEqual(unsavedListMetadataFields(saved, draft('주말에 볼 것', '토요일 밤', { cover: { kind: 'remove' } })), ['cover']);
  assert.deepEqual(unsavedListMetadataFields(saved, draft('주말에 볼 것', '토요일 밤', { pendingCover: true })), ['cover'], '위치를 정하는 중인 새 표지나 옮긴 기존 표지 위치도 잃는 입력이다');
  assert.equal(describeUnsavedListMetadata(['title', 'cover'], false), '제목·표지 변경은 저장되지 않습니다.');

  // After a partial save the details are stored; only the cover is still unsaved.
  const partiallySaved = { title: '새 제목', description: '토요일 밤' };
  assert.deepEqual(unsavedListMetadataFields(partiallySaved, draft('새 제목', '토요일 밤', { cover: { kind: 'remove' } })), ['cover']);
});

test('기존 표지 위치를 옮기는 중에 닫으면 저장하지 않은 표지 변경으로 본다', () => {
  const changes = loadSource('src/features/lists/listMetadataChanges.ts');
  const frames = [];
  const stages = [];
  const options = [];
  const { ListMetadataDialog } = loadSource('src/features/lists/ListMetadataDialog.tsx', {}, {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '../../components/artwork/ArtworkFocusStage': { ArtworkFocusStage: props => { stages.push(props); return null; } },
    '../../components/artwork/imageProcessing': { useObjectUrl: () => '' },
    '../../components/artwork/ArtworkOption': { ArtworkOption: props => { options.push(props); return null; } },
    '../../components/artwork/useArtworkFocusDraft': loadSource('src/components/artwork/useArtworkFocusDraft.ts', {}, {
      react: React,
      '../../lib/artwork': loadSource('src/lib/artwork.ts')
    }),
    '../../components/dialog/DestructiveActionConfirm': { DestructiveActionConfirm: () => null },
    '../../components/dialog/DialogFrame': { DialogFrame: props => { frames.push(props); return props.children; } },
    '../../components/ui': { ActionButton: () => null, FormField: () => null, Notice: () => null, SegmentedControl: () => null },
    '../../lib/artwork': loadSource('src/lib/artwork.ts'),
    './listMetadataChanges': changes
  });
  const list = {
    id: 1, title: '주말', description: '', kind: 'manual', cover_url: '/cover.jpg', cover_focus_x: 0.5, cover_focus_y: 0.5,
    has_custom_cover: true, item_count: 0
  };
  const lastFrame = () => frames[frames.length - 1];
  const lastStage = () => stages[stages.length - 1];
  act(() => { create(React.createElement(ListMetadataDialog, { initial: list, onClose() {}, onSave() {}, pending: false })); });
  assert.equal(lastFrame().dirty, false);

  act(() => options[options.length - 1].onAdjustFocus());
  act(() => lastStage().onFocusChange({ x: 0.5, y: 0.5 }));
  assert.equal(lastFrame().dirty, false, '위치를 그대로 두면 잃는 것이 없다');

  act(() => lastStage().onFocusChange({ x: 0.2, y: 0.5 }));
  assert.equal(lastFrame().dirty, true);
  assert.equal(lastFrame().discardDescription, '표지 변경은 저장되지 않습니다.');

  act(() => lastStage().onCancel());
  assert.equal(lastFrame().dirty, false, '위치 조정을 취소하면 옮긴 위치도 버린다');
});

test('기록 수정은 회차 값을 보내지 않아 저장된 회차와 활동 기록을 바꾸지 않는다', () => {
  const { trackingUpdatePayload } = loadSource('src/features/tracking/TrackingDialogs.tsx', {}, { react: React, 'react/jsx-runtime': jsxRuntime });
  // The read-only 회차 field shows the playthrough, which can differ from the stored repeats.
  const draft = {
    libraryCategory: 'anime', status: 'completed', progress: '12', total: '12', score: '8.5', repeats: '2',
    startedOn: '2026-09-01', finishedOn: '2026-09-20', startedOnUnknown: false, finishedOnUnknown: false, notes: ''
  };
  const payload = JSON.parse(JSON.stringify(trackingUpdatePayload(draft)));
  assert.equal('repeats' in payload, false);
  assert.equal(payload.score, 8.5);
  assert.equal(payload.status, 'completed');
});

test('기록 폼의 변경 여부는 저장될 값으로 비교한다', () => {
  const { trackingDraftChanged } = loadSource('src/features/tracking/TrackingDialogs.tsx', {}, { react: React, 'react/jsx-runtime': jsxRuntime });
  const draft = {
    libraryCategory: 'anime', status: 'in_progress', progress: '3', total: '12', score: '7', repeats: '1',
    startedOn: '2026-09-01', finishedOn: '', startedOnUnknown: false, finishedOnUnknown: false, notes: ''
  };
  assert.equal(trackingDraftChanged(draft, { ...draft }), false);
  assert.equal(trackingDraftChanged(draft, { ...draft, score: '7.0' }), false, '같은 점수로 저장되는 입력은 변경이 아니다');
  assert.equal(trackingDraftChanged({ ...draft, progress: '0' }, { ...draft, progress: '' }), false, '비운 진행량은 0으로 저장된다');
  assert.equal(trackingDraftChanged(draft, { ...draft, score: '8' }), true);
  assert.equal(trackingDraftChanged(draft, { ...draft, notes: '다시 보기' }), true);
  assert.equal(trackingDraftChanged(draft, { ...draft, status: 'completed' }), true);
});
