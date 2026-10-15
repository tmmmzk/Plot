const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { act, create } = require('react-test-renderer');
const reactQuery = require('@tanstack/react-query');
const { loadSource } = require('./load-source.cjs');

const config = loadSource('src/features/settings/notificationConfig.ts');
const schedule = loadSource('src/features/settings/notificationSchedule.ts');
const keys = loadSource('src/lib/queryKeys.ts');

test('알림 제공자와 입력칸은 서버의 제공자 목록·연결 키와 일치한다', () => {
  const modelSource = fs.readFileSync(path.join(__dirname, '../../backend/apps/notifications/models.py'), 'utf8');
  const providerChoices = modelSource.slice(modelSource.indexOf('class Provider('), modelSource.indexOf('\n\n    user ='));
  const providerValues = Object.fromEntries([...providerChoices.matchAll(/^\s{8}([A-Z_]+) = "([^"]+)",/gm)].map((match) => [match[1], match[2]]));
  const clientProviders = Array.from(config.providerOptions, ([provider]) => provider).sort();
  assert.deepEqual(clientProviders, Object.values(providerValues).sort());

  const configSource = fs.readFileSync(path.join(__dirname, '../../backend/apps/notifications/config.py'), 'utf8');
  const keyTable = configSource.slice(configSource.indexOf('CHANNEL_CONFIG_KEYS'), configSource.indexOf('\n}\n', configSource.indexOf('CHANNEL_CONFIG_KEYS')));
  const serverKeys = Object.fromEntries([...keyTable.matchAll(/^\s{4}Provider\.([A-Z_]+): \(([^)]*)\),$/gm)]
    .map((match) => [providerValues[match[1]], [...match[2].matchAll(/"([^"]+)"/g)].map((key) => key[1]).sort()]));
  assert.deepEqual(Object.keys(serverKeys).sort(), clientProviders);
  for (const provider of clientProviders) {
    const clientKeys = config.providerConnectionConfigurations[provider].rows.flat().map((field) => field.key).sort();
    assert.deepEqual(Array.from(clientKeys), serverKeys[provider], provider);
  }
});

test('입력을 서버 연결 키 그대로 요청 payload로 바꾸고 이름은 전송 수단 이름을 쓴다', () => {
  const draft = { ...config.emptyChannelDraft('telegram'), bot_token: 'secret-token', chat_id: ' -100123 ' };
  assert.equal(config.channelDraftIsComplete('telegram', draft), true);
  assert.deepEqual(JSON.parse(JSON.stringify(config.channelPayload('telegram', draft))), {
    name: 'Telegram', provider: 'telegram', enabled: true,
    config: { bot_token: 'secret-token', chat_id: '-100123' }
  });
  const ntfy = config.channelPayload('ntfy', { ...config.emptyChannelDraft('ntfy'), topic: 'plot_updates' });
  assert.deepEqual(JSON.parse(JSON.stringify(ntfy.config)), { server_url: 'https://ntfy.sh', topic: 'plot_updates', token: '' });
});

test('이메일 인증정보는 사용자 이름과 비밀번호를 함께 입력하거나 모두 비워 둔다', () => {
  const draft = {
    ...config.emptyChannelDraft('email'), smtp_host: 'smtp.example.com',
    from_email: 'sender@example.com', to_email: 'viewer@example.com'
  };
  for (const [username, password, expected] of [
    ['', '', true], ['user', '', false], ['', 'secret', false],
    ['user', 'secret', true], ['user', '   ', false], ['   ', 'secret', false]
  ]) {
    assert.equal(config.channelDraftIsComplete('email', { ...draft, username, password }), expected);
  }
  assert.equal(config.channelDraftIsComplete('email', { ...draft, smtp_port: '' }), false);
});

test('알림 추가는 제공자 기본값 밖의 입력이 있을 때만 닫기 전에 묻는다', () => {
  assert.equal(config.channelDraftTouched('discord', config.emptyChannelDraft('discord')), false, '제공자만 고른 폼은 잃는 입력이 없다');
  assert.equal(config.channelDraftTouched('email', config.emptyChannelDraft('email')), false, '기본 포트와 보안 방식은 입력이 아니다');
  assert.equal(config.channelDraftTouched('discord', { ...config.emptyChannelDraft('discord'), webhook_url: '   ' }), false);
  assert.equal(config.channelDraftTouched('discord', { ...config.emptyChannelDraft('discord'), webhook_url: 'https://discord.com/api/webhooks/1' }), true);
  assert.equal(config.channelDraftTouched('email', { ...config.emptyChannelDraft('email'), smtp_port: '465' }), true);
});

test('알림 일정 draft와 payload 변환은 서버 응답과 원본 배열을 변경하지 않는다', () => {
  const channel = { enabled: true };
  const rule = { enabled: true, delivery_mode: 'before', lead_minutes: 60, digest_time: '09:00:00', excluded_media_ids: [3] };
  const draft = schedule.createScheduleDraft(channel, rule);
  draft.excludedMediaIds.push(5);
  assert.deepEqual(rule.excluded_media_ids, [3]);
  assert.equal(schedule.sameSchedule(draft, schedule.createScheduleDraft(channel, rule)), false);
  assert.deepEqual(JSON.parse(JSON.stringify(schedule.schedulePatch({ ...draft, deliveryMode: 'daily_digest', digestTime: '10:30' }))), {
    enabled: true, delivery_mode: 'daily_digest', lead_minutes: 60,
    digest_time: '10:30', digest_days_ahead: 0, excluded_media_ids: [3, 5]
  });
});

test('알림 저장 실패 후 서버 상태를 다시 읽고 같은 화면에서 재시도할 수 있다', async () => {
  const client = new reactQuery.QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const channel = { id: 1, name: '알림', enabled: true };
  const rule = { id: 2, channel_id: 1, enabled: true, delivery_mode: 'before', lead_minutes: 60, digest_time: '09:00:00', excluded_media_ids: [] };
  client.setQueryData(keys.queryKeys.notifications.channels, [channel]);
  client.setQueryData(keys.queryKeys.notifications.rules, [rule]);
  client.setQueryData(keys.queryKeys.library.all, []);
  let attempts = 0;
  let saved = 0;
  let current;
  const hooks = loadSource('src/features/settings/useNotificationSettings.ts', {}, {
    react: React,
    '@tanstack/react-query': reactQuery,
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../lib/queryKeys': keys,
    './notificationSchedule': schedule,
    '../../api/notifications': {
      listNotificationChannels: async () => [channel],
      listNotificationRules: async () => [rule],
      setNotificationEnabled: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('저장 실패');
        return { channel: { ...channel, enabled: false }, rule: { ...rule, enabled: false } };
      }
    },
    '../../api/library': { listLibrary: async () => [] }
  });
  function Harness() {
    current = hooks.useNotificationSettings({ onCreated() {}, onDeleted() {}, onSaved() { saved += 1; } });
    return null;
  }
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(reactQuery.QueryClientProvider, { client }, React.createElement(Harness)));
  });
  const variables = { channelId: 1, enabled: false, ruleId: 2, rulePatch: { enabled: false } };
  await act(async () => {
    await assert.rejects(current.saveMutation.mutateAsync(variables), /저장 실패/);
  });
  assert.equal(saved, 0);
  assert.equal(client.getQueryData(keys.queryKeys.notifications.channels)[0].enabled, true);
  await act(async () => { await current.saveMutation.mutateAsync(variables); });
  assert.equal(saved, 1);
  assert.equal(client.getQueryData(keys.queryKeys.notifications.channels)[0].enabled, false);
  await act(async () => renderer.unmount());
  client.clear();
});

test('테스트 알림 응답이 갱신되어도 편집 중인 일정은 유지한다', async () => {
  const pass = ({ children }) => children;
  const { NotificationScheduleDialog } = loadSource('src/features/settings/NotificationScheduleDialog.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    './notificationSchedule': schedule,
    '../../components/dialog/DialogFrame': { DialogFrame: pass },
    '../../components/dialog/DestructiveActionConfirm': { DestructiveActionConfirm: pass },
    '../../components/ui': { ActionButton: 'button', FormField: ({ children, label }) => children(label), Notice: pass, OverflowText: pass, Select: 'select', Switch: 'input', TextInput: 'input', TokenSelect: () => null },
    '../../lib/mediaDefinitions': { mediaTypeLabels: {} }
  });
  let saved;
  const props = {
    channel: { id: 1, name: '알림', enabled: true, destination_label: 'Discord', last_tested_at: null },
    rule: { id: 2, enabled: true, delivery_mode: 'before', lead_minutes: 60, digest_time: '09:00:00', excluded_media_ids: [] },
    mediaOptions: [], onClose() {}, onDelete() {}, onTest() {},
    onSave(patch) { saved = patch; }, deletePending: false, savePending: false, testPending: false
  };
  let renderer;
  await act(async () => { renderer = create(React.createElement(NotificationScheduleDialog, props)); });
  const leadField = () => renderer.root.findAllByType('select').find((field) => field.props.id === '알림 시각');
  await act(async () => { leadField().props.onChange({ target: { value: '30' } }); });
  await act(async () => {
    renderer.update(React.createElement(NotificationScheduleDialog, {
      ...props, channel: { ...props.channel, last_tested_at: '2026-09-20T07:00:00Z', last_test_success: true }
    }));
  });
  assert.equal(leadField().props.value, 30);
  await act(async () => { renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }); });
  assert.equal(saved.lead_minutes, 30);
  await act(async () => {
    renderer.update(React.createElement(NotificationScheduleDialog, { ...props, channel: { ...props.channel, id: 3 } }));
  });
  assert.equal(leadField().props.value, 60);
  await act(async () => renderer.unmount());
});
