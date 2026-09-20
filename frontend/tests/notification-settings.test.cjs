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

test('알림 제공자 정의는 서버 제공자 목록과 일치하고 입력을 요청 payload로 변환한다', () => {
  const modelSource = fs.readFileSync(path.join(__dirname, '../../backend/apps/notifications/models.py'), 'utf8');
  const providerChoices = modelSource.slice(modelSource.indexOf('class Provider('), modelSource.indexOf('\n\n    user ='));
  const serverProviders = [...providerChoices.matchAll(/^\s{8}[A-Z_]+ = "([^"]+)",/gm)].map((match) => match[1]).sort();
  const clientProviders = JSON.parse(JSON.stringify(config.providerOptions.map(([provider]) => provider))).sort();
  assert.deepEqual(clientProviders, serverProviders);

  const draft = {
    ...config.emptyChannelDraft('telegram'),
    name: '  일정 알림  ',
    botToken: 'secret-token',
    chatId: ' -100123 '
  };
  assert.equal(config.channelDraftIsComplete('telegram', draft), true);
  assert.deepEqual(JSON.parse(JSON.stringify(config.channelPayload('telegram', draft))), {
    name: '일정 알림', provider: 'telegram', enabled: true,
    config: { bot_token: 'secret-token', chat_id: '-100123' }
  });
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
    '../../api': {
      listLibrary: async () => [],
      listNotificationChannels: async () => [channel],
      listNotificationRules: async () => [rule],
      setNotificationEnabled: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('저장 실패');
        return { channel: { ...channel, enabled: false }, rule: { ...rule, enabled: false } };
      }
    }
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
