const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

function loadManagedUserDialog() {
  return loadSource('src/features/settings/admin/AdminUsers.tsx', {}, {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../../components/dialog/DialogFrame': {
      DialogFrame: props => React.createElement('dialog-frame', props, props.children)
    },
    '../../../components/ui': {
      ActionButton: props => React.createElement('button', props, props.children),
      FormField: ({ children, label }) => React.createElement('field', { label }, children(label)),
      Notice: () => null,
      OverflowText: ({ children }) => children,
      Switch: props => React.createElement('switch', props),
      Select: 'select',
      TextArea: 'textarea',
      TextInput: 'input'
    }
  }).ManagedUserDialog;
}

function dialogHarness() {
  const ManagedUserDialog = loadManagedUserDialog();
  const onClose = mock.fn();
  const updates = [];
  const resets = [];
  const currentUser = { id: 1, username: 'admin', email: 'admin@example.com', is_superuser: true };
  let target = { id: 2, username: 'test', email: 'test@example.com', avatar_data_url: '', role: 'user', is_active: true, last_login: null };
  const props = () => ({
    currentUser,
    onClose,
    onOpenPassword() {},
    onResetPassword: (...args) => resets.push(args),
    onUpdate: (...args) => updates.push(args),
    passwordError: '',
    passwordPending: false,
    target,
    updateError: '',
    updatePending: false
  });
  let renderer;
  act(() => { renderer = create(React.createElement(ManagedUserDialog, props())); });
  const frame = () => renderer.root.findByType('dialog-frame').props;
  const field = label => renderer.root.find(node => node.type === 'input' && node.props.id === label);
  const type = (label, value) => act(() => field(label).props.onChange({ target: { value } }));
  const submit = () => act(() => renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }));
  return {
    frame,
    field,
    type,
    submit,
    onClose,
    updates,
    resets,
    setActive: checked => act(() => renderer.root.findByType('switch').props.onChange({ target: { checked } })),
    active: () => renderer.root.findByType('switch').props.checked,
    openPassword: () => act(() => renderer.root.find(node => node.type === 'button' && node.props.className === 'managedUserPasswordTrigger').props.onClick()),
    back: () => act(() => frame().onBack()),
    saveTarget: patch => {
      target = { ...target, ...patch };
      act(() => renderer.update(React.createElement(ManagedUserDialog, props())));
    }
  };
}

test('사용자 관리는 단계를 오가도 입력을 유지하고, 되돌리면 저장하지 않은 변경이 없다', () => {
  const dialog = dialogHarness();
  assert.equal(dialog.frame().dirty, false);

  dialog.setActive(false);
  assert.equal(dialog.frame().dirty, true);
  assert.equal(dialog.frame().discardDescription, '계정 설정 변경은 저장되지 않습니다.');

  dialog.openPassword();
  assert.equal(dialog.frame().stage, 'password');
  dialog.type('새 비밀번호', 'new-secret');
  assert.equal(dialog.frame().discardDescription, '계정 설정·비밀번호 재설정 변경은 저장되지 않습니다.');

  dialog.back();
  assert.equal(dialog.frame().stage, 'manage');
  assert.equal(dialog.active(), false, '비밀번호 단계에 다녀와도 바꾼 활성화 상태가 남는다');
  dialog.openPassword();
  assert.equal(dialog.field('새 비밀번호').props.value, 'new-secret');

  dialog.type('새 비밀번호', '');
  dialog.back();
  dialog.setActive(true);
  assert.equal(dialog.frame().dirty, false, '모두 원래대로 되돌리면 닫을 때 묻지 않는다');
});

test('비밀번호 재설정에 성공해도 계정 설정 변경이 남아 있으면 닫지 않고 그 단계로 돌아간다', () => {
  const dialog = dialogHarness();
  dialog.setActive(false);
  dialog.openPassword();
  dialog.type('새 비밀번호', 'new-secret');
  dialog.type('새 비밀번호 확인', 'new-secret');
  dialog.type('현재 관리자 비밀번호', 'admin-secret');
  dialog.submit();
  assert.equal(dialog.resets.length, 1);

  act(() => dialog.resets[0][3]());
  assert.equal(dialog.onClose.mock.callCount(), 0);
  assert.equal(dialog.frame().stage, 'manage');
  assert.equal(dialog.active(), false);
  assert.equal(dialog.frame().discardDescription, '계정 설정 변경은 저장되지 않습니다.', '재설정한 비밀번호 입력은 비운다');
  dialog.openPassword();
  assert.equal(dialog.field('새 비밀번호').props.value, '');
});

test('계정 설정 저장에 성공하면 남은 비밀번호 입력이 있을 때만 그 단계로 가고, 없으면 닫는다', () => {
  const dialog = dialogHarness();
  dialog.openPassword();
  dialog.type('새 비밀번호', 'new-secret');
  dialog.back();
  dialog.setActive(false);
  dialog.type('현재 관리자 비밀번호', 'admin-secret');
  dialog.submit();
  assert.deepEqual({ ...dialog.updates[0][0] }, { current_password: 'admin-secret', is_active: false });

  dialog.saveTarget({ is_active: false });
  act(() => dialog.updates[0][1]());
  assert.equal(dialog.onClose.mock.callCount(), 0);
  assert.equal(dialog.frame().stage, 'password');
  assert.equal(dialog.frame().discardDescription, '비밀번호 재설정 변경은 저장되지 않습니다.', '저장한 계정 설정은 더 이상 변경이 아니다');

  dialog.type('새 비밀번호', '');
  dialog.back();
  dialog.setActive(true);
  dialog.type('현재 관리자 비밀번호', 'admin-secret');
  dialog.submit();
  dialog.saveTarget({ is_active: true });
  act(() => dialog.updates[1][1]());
  assert.equal(dialog.onClose.mock.callCount(), 1);
});
