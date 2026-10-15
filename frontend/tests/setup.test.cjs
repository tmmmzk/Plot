const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

const preferenceOptions = loadSource('src/lib/preferenceOptions.ts');
const { preferencesMutationScope } = loadSource('src/lib/preferences.ts');
const { queryKeys } = loadSource('src/lib/queryKeys.ts');

function nodeText(node) {
  return node.children.map((child) => typeof child === 'string' ? child : nodeText(child)).join('');
}

async function harness({ failImport = false, failCompletion = false, isStaff = true } = {}) {
  const writes = [], finishes = [], themes = [];
  const preferences = { theme: 'system', date_format: 'yyyy-mm-dd', time_format: '24h' };
  const api = {
    getPreferences: async () => ({ ...preferences, theme: 'dark' }),
    updatePreferences: async (patch) => {
      if (patch.setup_completed && failCompletion) throw new Error('save failed');
      writes.push(patch);
      return { ...preferences, ...patch };
    },
    importUserData: async () => {
      if (failImport) throw new Error('invalid backup');
      return { media_count: 3, tracking_count: 4 };
    },
  };
  const ActionButton = ({ children, loading, loadingLabel, ...props }) =>
    React.createElement('button', props, loading ? loadingLabel : children);
  const Notice = ({ children, state }) => React.createElement('div', { 'data-state': state }, children);
  const SettingsRows = ({ children }) => React.createElement('div', null, children);
  const SettingsSelectRow = ({ disabled, label, onChange, options, value }) => React.createElement('label', null, label,
    React.createElement('select', { disabled, value, onChange: (event) => onChange(event.target.value) },
      options.map(([optionValue, text]) => React.createElement('option', { key: optionValue, value: optionValue }, text))));
  const { SetupScreen } = loadSource('src/features/setup/SetupScreen.tsx', {
    window: { scrollTo() {} },
  }, {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': require('@tanstack/react-query'),
    '../../api/auth': api,
    '../../components/ui': { ActionButton, Notice, SettingsRows, SettingsSelectRow },
    '../../lib/preferenceOptions': preferenceOptions,
    '../../lib/preferences': { preferencesMutationScope },
    '../../lib/queryKeys': { queryKeys },
    '../../lib/theme': { useTheme(theme) { themes.push(theme); } },
    '../../lib/trackingCache': { invalidateTrackingQueries: async () => {} },
    '../settings/ProviderSettings': { ProviderSettings: () => React.createElement('div') },
  });
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(SetupScreen, { isStaff, preferences, onFinish: () => finishes.push('home') }),
    ));
  });

  const app = {
    writes,
    finishes,
    themes,
    button(label) {
      return renderer.root.findAllByType('button').find((button) => nodeText(button) === label);
    },
    async click(label) {
      const button = this.button(label);
      assert.ok(button, `${label} 버튼을 찾을 수 없습니다`);
      await act(async () => {
        button.props.onClick();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
    async selectFile(file) {
      const input = renderer.root.findByType('input');
      await act(async () => {
        input.props.onChange({ target: { files: [file] }, currentTarget: { value: file.name } });
      });
    },
    async changeSelect(currentValue, value) {
      const select = renderer.root.findAllByType('select').find((item) => item.props.value === currentValue);
      assert.ok(select, `${currentValue} 선택 항목을 찾을 수 없습니다`);
      await act(async () => select.props.onChange({ target: { value } }));
    },
    text() {
      return nodeText(renderer.root);
    },
    close() {
      act(() => renderer.unmount());
      queryClient.clear();
    },
  };
  return app;
}

test('theme choice previews immediately and is saved on the next step', async (t) => {
  const app = await harness();
  t.after(() => app.close());
  await app.click('다음');
  await app.changeSelect('system', 'dark');
  assert.equal(app.themes.at(-1), 'dark');
  await app.click('다음');
  assert.equal(app.writes[0].theme, 'dark');
});

test('skipping setup only records completion', async (t) => {
  const app = await harness();
  t.after(() => app.close());
  await app.click('건너뛰기');
  assert.equal(JSON.stringify(app.writes), JSON.stringify([{ setup_completed: true }]));
  assert.deepEqual(app.finishes, ['home']);
});

test('setup can continue without a backup and saves completion before showing Start', async (t) => {
  const app = await harness();
  t.after(() => app.close());
  await app.click('다음');
  assert.equal(app.button('건너뛰기'), undefined);
  await app.click('다음');
  await app.click('다음');
  await app.click('다음');
  assert.equal(app.writes.at(-1).setup_completed, true);
  assert.ok(app.button('시작하기'));
  assert.deepEqual(app.finishes, []);
  await app.click('시작하기');
  assert.deepEqual(app.finishes, ['home']);
});

test('regular users complete setup without the provider step', async (t) => {
  const app = await harness({ isStaff: false });
  t.after(() => app.close());
  await app.click('다음');
  await app.click('다음');
  await app.click('다음');
  assert.equal(app.writes.at(-1).setup_completed, true);
  assert.ok(app.button('시작하기'));
  assert.doesNotMatch(app.text(), /제공자 설정/);
});

test('backup requires an explicit import before setup can finish', async (t) => {
  const app = await harness();
  t.after(() => app.close());
  await app.click('다음');
  await app.click('다음');
  await app.click('다음');
  await app.selectFile({ name: 'backup.json', size: 100 });
  assert.equal(app.button('다음').props.disabled, true);
  await app.click('불러오기');
  assert.equal(app.button('다음').props.disabled, false);
  await app.click('다음');
  assert.equal(app.writes.at(-1).setup_completed, true);
});

test('failed backup stays retryable and can be deselected to continue', async (t) => {
  const app = await harness({ failImport: true });
  t.after(() => app.close());
  await app.click('다음');
  await app.click('다음');
  await app.click('다음');
  await app.selectFile({ name: 'bad.json', size: 100 });
  await app.click('불러오기');
  assert.match(app.text(), /invalid backup/);
  assert.equal(app.button('다음').props.disabled, true);
  await app.click('선택 취소');
  assert.equal(app.button('다음').props.disabled, false);
});

test('failed completion does not show a completed screen', async (t) => {
  const app = await harness({ failCompletion: true });
  t.after(() => app.close());
  for (let i = 0; i < 4; i++) await app.click('다음');
  assert.equal(app.button('시작하기'), undefined);
  assert.match(app.text(), /save failed/);
  assert.deepEqual(app.finishes, []);
});
