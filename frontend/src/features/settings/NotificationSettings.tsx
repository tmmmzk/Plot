import {
  faArrowUpRightFromSquare,
  faFloppyDisk,
  faPaperPlane,
  faPenToSquare,
  faPlus,
  faTrashCan,
  faXmark
} from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useMemo, useState } from "react";

import {
  createNotificationChannel,
  deleteNotificationChannel,
  listLibrary,
  listNotificationChannels,
  listNotificationRules,
  testNotificationChannel,
  setNotificationEnabled
} from "../../api";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { mediaTypeLabels } from "../../lib/media";
import { queryKeys } from "../../lib/queryKeys";
import type {
  LibrarySummary,
  NotificationChannel,
  NotificationChannelCreate,
  NotificationDeliveryMode,
  NotificationMediaType,
  NotificationProvider,
  NotificationRule,
  NotificationRulePatch
} from "../../types";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, FormField, LoadingSpinner, Notice, OverflowText, SettingsSection, Switch } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

type ChannelDraft = {
  name: string;
  webhookUrl: string;
  botToken: string;
  chatId: string;
  serverUrl: string;
  topic: string;
  accessToken: string;
  appToken: string;
  userKey: string;
  smtpHost: string;
  smtpPort: string;
  security: string;
  username: string;
  password: string;
  fromEmail: string;
  toEmail: string;
  target: string;
  eventName: string;
  roomId: string;
  serviceUrl: string;
};

type ConnectionField = {
  draftKey: keyof ChannelDraft;
  configKey: string;
  label: string;
  placeholder?: string;
  type?: "text" | "url" | "password";
  optional?: boolean;
};

type ProviderConnectionConfiguration = {
  rows: ConnectionField[][];
  setupUrl?: string;
  defaults?: Partial<ChannelDraft>;
};

type ScheduleDraft = {
  enabled: boolean;
  deliveryMode: NotificationDeliveryMode;
  leadMinutes: number;
  digestTime: string;
  excludedMediaIds: number[];
};

const leadOptions: Array<[number, string]> = [
  [0, "일정 시각"],
  [10, "10분 전"],
  [30, "30분 전"],
  [60, "1시간 전"],
  [180, "3시간 전"],
  [1_440, "1일 전"],
  [10_080, "1주 전"]
];

const providerOptions: Array<[NotificationProvider, string]> = [
  ["discord", "Discord"],
  ["telegram", "Telegram"],
  ["slack", "Slack"],
  ["google-chat", "Google Chat"],
  ["mattermost", "Mattermost"],
  ["ntfy", "ntfy"],
  ["gotify", "Gotify"],
  ["pushover", "Pushover"],
  ["pushbullet", "Pushbullet"],
  ["apprise-api", "Apprise API"],
  ["bark", "Bark"],
  ["chanify", "Chanify"],
  ["guilded", "Guilded"],
  ["home-assistant", "Home Assistant"],
  ["ifttt", "IFTTT"],
  ["matrix", "Matrix"],
  ["rocket-chat", "Rocket.Chat"],
  ["synology-chat", "Synology Chat"],
  ["webex", "Webex"],
  ["email", "이메일"],
  ["apprise", "Apprise URL"]
];

const providerConnectionConfigurations: Partial<Record<NotificationProvider, ProviderConnectionConfiguration>> = {
  discord: {
    rows: [[{ draftKey: "webhookUrl", configKey: "webhook_url", label: "Discord 웹훅 주소", placeholder: "https://discord.com/api/webhooks/…", type: "password" }]],
    setupUrl: "https://appriseit.com/services/discord/"
  },
  telegram: {
    rows: [[
      { draftKey: "botToken", configKey: "bot_token", label: "봇 토큰", placeholder: "BotFather에서 받은 토큰", type: "password" },
      { draftKey: "chatId", configKey: "chat_id", label: "채팅 ID", placeholder: "예: -1001234567890" }
    ]],
    setupUrl: "https://appriseit.com/services/telegram/"
  },
  slack: {
    rows: [[{ draftKey: "webhookUrl", configKey: "webhook_url", label: "Slack 웹훅 주소", placeholder: "https://hooks.slack.com/services/…", type: "password" }]],
    setupUrl: "https://appriseit.com/services/slack/"
  },
  "google-chat": {
    rows: [[{ draftKey: "webhookUrl", configKey: "webhook_url", label: "Google Chat 웹훅 주소", placeholder: "https://chat.googleapis.com/v1/spaces/…", type: "password" }]],
    setupUrl: "https://appriseit.com/services/googlechat/"
  },
  mattermost: {
    rows: [[{ draftKey: "webhookUrl", configKey: "webhook_url", label: "Mattermost 웹훅 주소", placeholder: "https://mattermost.example.com/hooks/…", type: "password" }]],
    setupUrl: "https://appriseit.com/services/mattermost/"
  },
  ntfy: {
    defaults: { serverUrl: "https://ntfy.sh" },
    rows: [
      [
        { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://ntfy.sh", type: "url" },
        { draftKey: "topic", configKey: "topic", label: "토픽", placeholder: "예: plot_updates" }
      ],
      [{ draftKey: "accessToken", configKey: "token", label: "액세스 토큰 (선택)", type: "password", optional: true }]
    ],
    setupUrl: "https://appriseit.com/services/ntfy/"
  },
  gotify: {
    rows: [[
      { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://gotify.example.com", type: "url" },
      { draftKey: "accessToken", configKey: "token", label: "애플리케이션 토큰", type: "password" }
    ]],
    setupUrl: "https://appriseit.com/services/gotify/"
  },
  pushover: {
    rows: [[
      { draftKey: "userKey", configKey: "user_key", label: "사용자/그룹 키", type: "password" },
      { draftKey: "appToken", configKey: "app_token", label: "애플리케이션 토큰", type: "password" }
    ]],
    setupUrl: "https://appriseit.com/services/pushover/"
  },
  pushbullet: {
    rows: [[{ draftKey: "accessToken", configKey: "token", label: "액세스 토큰", type: "password" }]],
    setupUrl: "https://appriseit.com/services/pushbullet/"
  },
  "apprise-api": {
    rows: [[
      { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://notify.example.com", type: "url" },
      { draftKey: "accessToken", configKey: "token", label: "설정 키", type: "password" }
    ]],
    setupUrl: "https://appriseit.com/services/apprise_api/"
  },
  apprise: {
    rows: [[{
      draftKey: "serviceUrl",
      configKey: "service_url",
      label: "Apprise URL",
      placeholder: "예: discord://…",
      type: "text"
    }]],
    setupUrl: "https://appriseit.com/services/"
  },
  bark: {
    defaults: { serverUrl: "https://api.day.app" },
    rows: [[
      { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://api.day.app", type: "url" },
      { draftKey: "accessToken", configKey: "device_key", label: "기기 키", type: "password" }
    ]],
    setupUrl: "https://appriseit.com/services/bark/"
  },
  chanify: {
    rows: [[{ draftKey: "accessToken", configKey: "token", label: "토큰", type: "password" }]],
    setupUrl: "https://appriseit.com/services/chanify/"
  },
  guilded: {
    rows: [[{ draftKey: "webhookUrl", configKey: "webhook_url", label: "웹훅 주소", placeholder: "https://media.guilded.gg/webhooks/…", type: "password" }]],
    setupUrl: "https://appriseit.com/services/guilded/"
  },
  "home-assistant": {
    rows: [
      [
        { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://home.example.com", type: "url" },
        { draftKey: "accessToken", configKey: "access_token", label: "장기 액세스 토큰", type: "password" }
      ],
      [{ draftKey: "target", configKey: "target", label: "전송 대상 (선택)", placeholder: "예: mobile_app_phone", optional: true }]
    ],
    setupUrl: "https://appriseit.com/services/homeassistant/"
  },
  ifttt: {
    rows: [[
      { draftKey: "accessToken", configKey: "webhook_key", label: "웹훅 키", type: "password" },
      { draftKey: "eventName", configKey: "event", label: "이벤트 이름", placeholder: "예: plot_release" }
    ]],
    setupUrl: "https://appriseit.com/services/ifttt/"
  },
  matrix: {
    rows: [
      [
        { draftKey: "serverUrl", configKey: "server_url", label: "홈서버 주소", placeholder: "https://matrix.example.com", type: "url" },
        { draftKey: "accessToken", configKey: "access_token", label: "액세스 토큰", type: "password" }
      ],
      [{ draftKey: "roomId", configKey: "room", label: "룸 ID 또는 별칭", placeholder: "예: #plot:matrix.example.com" }]
    ],
    setupUrl: "https://appriseit.com/services/matrix/"
  },
  "rocket-chat": {
    rows: [[{ draftKey: "webhookUrl", configKey: "webhook_url", label: "수신 웹훅 주소", placeholder: "https://chat.example.com/hooks/…", type: "password" }]],
    setupUrl: "https://appriseit.com/services/rocketchat/"
  },
  "synology-chat": {
    rows: [[
      { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://chat.example.com", type: "url" },
      { draftKey: "accessToken", configKey: "token", label: "수신 웹훅 토큰", type: "password" }
    ]],
    setupUrl: "https://appriseit.com/services/synology_chat/"
  },
  webex: {
    rows: [[
      { draftKey: "accessToken", configKey: "access_token", label: "봇 액세스 토큰", type: "password" },
      { draftKey: "roomId", configKey: "room_id", label: "룸 ID" }
    ]],
    setupUrl: "https://appriseit.com/services/wxteams/"
  }
};

const notificationMediaTypes: NotificationMediaType[] = ["movie", "tv", "anime", "manga", "game", "book"];

function emptyChannelDraft(provider: NotificationProvider = "discord"): ChannelDraft {
  const draft: ChannelDraft = {
    name: providerOptions.find(([value]) => value === provider)?.[1] ?? "알림",
    webhookUrl: "",
    botToken: "",
    chatId: "",
    serverUrl: "",
    topic: "",
    accessToken: "",
    appToken: "",
    userKey: "",
    smtpHost: "",
    smtpPort: "587",
    security: "starttls",
    username: "",
    password: "",
    fromEmail: "",
    toEmail: "",
    target: "",
    eventName: "",
    roomId: "",
    serviceUrl: ""
  };
  return { ...draft, ...providerConnectionConfigurations[provider]?.defaults };
}

function channelConfig(provider: NotificationProvider, draft: ChannelDraft): Record<string, string | number> {
  const connection = providerConnectionConfigurations[provider];
  if (connection) {
    return Object.fromEntries(connection.rows.flat().map((field) => [field.configKey, draft[field.draftKey].trim()]));
  }
  return {
    smtp_host: draft.smtpHost.trim(),
    smtp_port: Number(draft.smtpPort),
    security: draft.security,
    username: draft.username.trim(),
    password: draft.password,
    from_email: draft.fromEmail.trim(),
    to_email: draft.toEmail.trim()
  };
}

function channelDraftIsComplete(provider: NotificationProvider, draft: ChannelDraft) {
  if (!draft.name.trim()) return false;
  const connection = providerConnectionConfigurations[provider];
  if (connection) return connection.rows.flat().every((field) => field.optional || Boolean(draft[field.draftKey].trim()));
  return Boolean(
    draft.smtpHost.trim()
    && draft.smtpPort.trim()
    && draft.fromEmail.trim()
    && draft.toEmail.trim()
    && (!draft.username.trim() || draft.password)
  );
}

function scheduleDraft(channel: NotificationChannel, rule: NotificationRule): ScheduleDraft {
  return {
    enabled: channel.enabled && rule.enabled,
    deliveryMode: rule.delivery_mode,
    leadMinutes: rule.lead_minutes,
    digestTime: rule.digest_time.slice(0, 5),
    excludedMediaIds: [...rule.excluded_media_ids]
  };
}

function scheduleDraftIsComplete(draft: ScheduleDraft) {
  return draft.deliveryMode !== "daily_digest" || Boolean(draft.digestTime);
}

function schedulePatch(draft: ScheduleDraft): NotificationRulePatch {
  return {
    enabled: draft.enabled,
    delivery_mode: draft.deliveryMode,
    lead_minutes: draft.leadMinutes,
    digest_time: draft.digestTime,
    digest_days_ahead: 0,
    excluded_media_ids: draft.excludedMediaIds
  };
}

function sameSchedule(left: ScheduleDraft, right: ScheduleDraft) {
  return left.enabled === right.enabled
    && left.deliveryMode === right.deliveryMode
    && left.leadMinutes === right.leadMinutes
    && left.digestTime === right.digestTime
    && left.excludedMediaIds.length === right.excludedMediaIds.length
    && left.excludedMediaIds.every((mediaId, index) => mediaId === right.excludedMediaIds[index]);
}

function replaceChannel(channels: NotificationChannel[] | undefined, updated: NotificationChannel) {
  return channels?.map((channel) => channel.id === updated.id ? updated : channel);
}

function replaceRule(rules: NotificationRule[] | undefined, updated: NotificationRule) {
  return rules?.map((rule) => rule.id === updated.id ? updated : rule);
}

function latestMediaOptions(library: LibrarySummary[] | undefined) {
  const byMedia = new Map<number, LibrarySummary>();
  for (const item of library ?? []) {
    if (item.season_number !== null || !notificationMediaTypes.includes(item.media_type as NotificationMediaType)) continue;
    const current = byMedia.get(item.media_id);
    if (!current || item.playthrough > current.playthrough || (item.playthrough === current.playthrough && item.id > current.id)) {
      byMedia.set(item.media_id, item);
    }
  }
  return [...byMedia.values()].sort((left, right) => left.title.localeCompare(right.title));
}

export default function NotificationSettings() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);
  const [provider, setProvider] = useState<NotificationProvider>("discord");
  const [channelForm, setChannelForm] = useState<ChannelDraft>(() => emptyChannelDraft());
  const channelsQuery = useQuery({ queryKey: queryKeys.notifications.channels, queryFn: listNotificationChannels });
  const rulesQuery = useQuery({ queryKey: queryKeys.notifications.rules, queryFn: listNotificationRules });
  const libraryQuery = useQuery({ queryKey: queryKeys.library.all, queryFn: () => listLibrary() });
  const mediaOptions = useMemo(() => latestMediaOptions(libraryQuery.data), [libraryQuery.data]);

  const createChannelMutation = useMutation({
    mutationFn: createNotificationChannel,
    onSuccess: (created) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => [...(channels ?? []), created]);
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules });
      setChannelForm(emptyChannelDraft(provider));
      setCreating(false);
      showToast("알림 채널을 추가했습니다");
    }
  });
  const saveMutation = useMutation({
    mutationFn: async ({ channelId, enabled, ruleId, rulePatch }: {
      channelId: number;
      enabled: boolean;
      ruleId: number;
      rulePatch: NotificationRulePatch;
    }) => {
      const result = await setNotificationEnabled(channelId, enabled, ruleId, rulePatch);
      if (!result.rule) throw new Error("저장된 알림 규칙을 불러오지 못했습니다");
      return { channel: result.channel, rule: result.rule };
    },
    onSuccess: ({ channel, rule }) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, channel));
      queryClient.setQueryData<NotificationRule[]>(queryKeys.notifications.rules, (rules) => replaceRule(rules, rule));
      setSelectedChannelId(null);
      showToast("알림 설정을 저장했습니다");
    },
    onError: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.channels }),
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules })
    ])
  });
  const testMutation = useMutation({
    mutationFn: testNotificationChannel,
    onSuccess: (updated) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, updated));
      showToast("테스트 알림을 보냈습니다");
    },
    onError: (error) => showToast(error.message || "테스트 알림을 보내지 못했습니다", "error"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications.channels })
  });
  const deleteChannelMutation = useMutation({
    mutationFn: deleteNotificationChannel,
    onSuccess: (_result, channelId) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => channels?.filter((channel) => channel.id !== channelId));
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules });
      setSelectedChannelId(null);
      showToast("알림 채널을 삭제했습니다");
    }
  });

  const changeProvider = (nextProvider: NotificationProvider) => {
    setProvider(nextProvider);
    setChannelForm(emptyChannelDraft(nextProvider));
  };
  const submitChannel = (event: FormEvent) => {
    event.preventDefault();
    if (!channelDraftIsComplete(provider, channelForm)) return;
    const payload: NotificationChannelCreate = {
      name: channelForm.name.trim(),
      provider,
      enabled: true,
      config: channelConfig(provider, channelForm)
    };
    createChannelMutation.mutate(payload);
  };

  const loading = channelsQuery.isLoading || rulesQuery.isLoading;
  const queryError = channelsQuery.error || rulesQuery.error;
  const selectedChannel = channelsQuery.data?.find((channel) => channel.id === selectedChannelId) ?? null;
  const selectedRule = rulesQuery.data?.find((rule) => rule.channel_id === selectedChannelId);

  const openCreate = () => {
    createChannelMutation.reset();
    setProvider("discord");
    setChannelForm(emptyChannelDraft());
    setCreating(true);
  };

  return (
    <div className="settingsTabPanel notificationSettings">
      <SettingsSection
        headingActions={(
          <ActionButton variant="primary" onClick={openCreate} size="compact">
            <FontAwesomeIcon icon={faPlus} />알림 추가
          </ActionButton>
        )}
        title="알림"
        description="작품 일정 알림을 받을 채널을 관리합니다. 알림 채널을 추가하면 작품 일정이 업데이트될 때마다 알림을 받을 수 있습니다."
      >
        {loading && <div className="sectionLoading"><LoadingSpinner label="알림 설정 불러오는 중" /></div>}
        {queryError && <Notice state="error">{queryError.message}</Notice>}
        {!loading && !queryError && channelsQuery.data?.length === 0 && (
          <div className="notificationEmpty"><strong>등록된 알림이 없습니다.</strong><span>알림 추가를 눌러 받을 곳을 연결해 주세요.</span></div>
        )}
        <ul className="notificationChannelList">
          {channelsQuery.data?.map((channel) => {
            const rule = rulesQuery.data?.find((candidate) => candidate.channel_id === channel.id);
            return (
              <NotificationChannelListItem
                channel={channel}
                onManage={() => setSelectedChannelId(channel.id)}
                rule={rule}
                key={channel.id}
              />
            );
          })}
        </ul>
      </SettingsSection>

      {creating && (
        <NotificationChannelCreateDialog
          draft={channelForm}
          error={createChannelMutation.error?.message ?? ""}
          pending={createChannelMutation.isPending}
          provider={provider}
          setDraft={setChannelForm}
          onChangeProvider={changeProvider}
          onClose={() => setCreating(false)}
          onSubmit={submitChannel}
        />
      )}
      {selectedChannel && (
        <NotificationChannelDialog
          channel={selectedChannel}
          deleteError={deleteChannelMutation.variables === selectedChannel.id ? deleteChannelMutation.error : null}
          deletePending={deleteChannelMutation.isPending && deleteChannelMutation.variables === selectedChannel.id}
          mediaOptions={mediaOptions}
          rule={selectedRule}
          saveError={saveMutation.variables?.channelId === selectedChannel.id ? saveMutation.error : null}
          savePending={saveMutation.isPending && saveMutation.variables?.channelId === selectedChannel.id}
          testPending={testMutation.isPending && testMutation.variables === selectedChannel.id}
          onClose={() => setSelectedChannelId(null)}
          onDelete={() => deleteChannelMutation.mutate(selectedChannel.id)}
          onSave={(rulePatch) => {
            if (!selectedRule) return;
            saveMutation.mutate({
              channelId: selectedChannel.id,
              enabled: rulePatch.enabled ?? selectedChannel.enabled,
              ruleId: selectedRule.id,
              rulePatch
            });
          }}
          onTest={() => testMutation.mutate(selectedChannel.id)}
        />
      )}
    </div>
  );
}

function ConnectionFields({
  draft,
  provider,
  setDraft
}: {
  draft: ChannelDraft;
  provider: NotificationProvider;
  setDraft: (update: (current: ChannelDraft) => ChannelDraft) => void;
}) {
  const configuration = providerConnectionConfigurations[provider];
  if (configuration) {
    return (
      <div className="notificationEmailFields">
        {configuration.rows.map((row, rowIndex) => (
          <div className={`notificationConnectionFields${row.length === 1 ? " singleField" : ""}`} key={rowIndex}>
            {row.map((field) => (
              <FormField label={field.label} key={field.configKey}>{(controlId) => (
                <input
                  autoComplete={field.type === "password" ? "new-password" : undefined}
                  className="formControl"
                  id={controlId}
                  onChange={(event) => setDraft((current) => ({ ...current, [field.draftKey]: event.target.value }))}
                  placeholder={field.placeholder}
                  type={field.type ?? "text"}
                  value={draft[field.draftKey]}
                />
              )}</FormField>
            ))}
          </div>
        ))}
        {configuration.setupUrl && (
          <a className="settingsHelpLink" href={configuration.setupUrl} rel="noreferrer" target="_blank">
            설정 방법 <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
          </a>
        )}
      </div>
    );
  }
  return (
    <div className="notificationEmailFields">
      <div className="notificationConnectionFields threeFields">
        <FormField label="SMTP 서버">{(controlId) => (
          <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, smtpHost: event.target.value }))} placeholder="smtp.example.com" value={draft.smtpHost} />
        )}</FormField>
        <FormField label="포트">{(controlId) => (
          <input className="formControl" id={controlId} max="65535" min="1" onChange={(event) => setDraft((current) => ({ ...current, smtpPort: event.target.value }))} type="number" value={draft.smtpPort} />
        )}</FormField>
        <FormField label="보안">{(controlId) => (
          <select className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, security: event.target.value }))} value={draft.security}>
            <option value="starttls">STARTTLS</option><option value="ssl">SSL/TLS</option><option value="none">사용 안 함</option>
          </select>
        )}</FormField>
      </div>
      <div className="notificationConnectionFields">
        <FormField label="사용자 이름">{(controlId) => (
          <input autoComplete="username" className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, username: event.target.value }))} value={draft.username} />
        )}</FormField>
        <FormField label="비밀번호">{(controlId) => (
          <input autoComplete="new-password" className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, password: event.target.value }))} type="password" value={draft.password} />
        )}</FormField>
      </div>
      <div className="notificationConnectionFields">
        <FormField label="보내는 이메일">{(controlId) => (
          <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, fromEmail: event.target.value }))} type="email" value={draft.fromEmail} />
        )}</FormField>
        <FormField label="받는 이메일">{(controlId) => (
          <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, toEmail: event.target.value }))} type="email" value={draft.toEmail} />
        )}</FormField>
      </div>
      <a className="settingsHelpLink" href="https://appriseit.com/services/email/" rel="noreferrer" target="_blank">
        설정 방법 <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
      </a>
    </div>
  );
}

function ruleTimingLabel(rule?: NotificationRule) {
  if (!rule) return "기본 설정을 준비하는 중";
  if (rule.delivery_mode === "daily_digest") return `매일 ${rule.digest_time.slice(0, 5)} · 하루 요약`;
  const lead = leadOptions.find(([value]) => value === rule.lead_minutes)?.[1] ?? `${rule.lead_minutes}분 전`;
  return `일정마다 ${lead}`;
}

function channelDestinationIdentifier(channel: NotificationChannel) {
  const segments = channel.destination_label.split("·").map((segment) => segment.trim()).filter(Boolean);
  return segments[segments.length - 1] ?? channel.destination_label;
}

function NotificationChannelListItem({
  channel,
  onManage,
  rule
}: {
  channel: NotificationChannel;
  onManage: () => void;
  rule?: NotificationRule;
}) {
  const enabled = channel.enabled && (rule?.enabled ?? true);
  return (
    <li className={`notificationChannelRow${enabled ? "" : " isInactive"}`}>
      <div className="notificationChannelIdentity">
        <div className="notificationChannelTitle">
          <OverflowText as="strong" tooltip={channel.name}>{channel.name}</OverflowText>
          <OverflowText as="small" tooltip={channelDestinationIdentifier(channel)}>{channelDestinationIdentifier(channel)}</OverflowText>
        </div>
        <OverflowText className="notificationTimingSummary" tooltip={`${ruleTimingLabel(rule)} · ${enabled ? "사용 중" : "꺼짐"}`}>{ruleTimingLabel(rule)} · {enabled ? "사용 중" : "꺼짐"}</OverflowText>
      </div>
      <ActionButton aria-label={`${channel.name} 알림 관리`} disabled={!rule} onClick={onManage} size="compact" type="button" variant="raised">
        <FontAwesomeIcon icon={faPenToSquare} />관리
      </ActionButton>
    </li>
  );
}

function NotificationChannelCreateDialog({
  draft,
  error,
  onChangeProvider,
  onClose,
  onSubmit,
  pending,
  provider,
  setDraft
}: {
  draft: ChannelDraft;
  error: string;
  onChangeProvider: (provider: NotificationProvider) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  pending: boolean;
  provider: NotificationProvider;
  setDraft: (update: (current: ChannelDraft) => ChannelDraft) => void;
}) {
  return (
    <DialogFrame className="notificationDialog" onClose={onClose} title="알림 추가">
      <form className="notificationChannelForm" onSubmit={onSubmit}>
        <FormField label="전송 수단">{(controlId) => (
          <select className="formControl" id={controlId} onChange={(event) => onChangeProvider(event.target.value as NotificationProvider)} value={provider}>
            {providerOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}</FormField>
        <ConnectionFields draft={draft} provider={provider} setDraft={setDraft} />
        {error && <Notice state="error">{error}</Notice>}
        <div className="notificationDialogActions is-end">
          <ActionButton data-dialog-close disabled={pending} type="button">취소</ActionButton>
          <ActionButton variant="primary" disabled={!channelDraftIsComplete(provider, draft)} loading={pending} loadingLabel="추가 중" type="submit">
            <FontAwesomeIcon icon={faPlus} />추가
          </ActionButton>
        </div>
      </form>
    </DialogFrame>
  );
}

function NotificationChannelDialog({
  channel,
  deleteError,
  deletePending,
  mediaOptions,
  onClose,
  onDelete,
  onSave,
  onTest,
  rule,
  saveError,
  savePending,
  testPending
}: {
  channel: NotificationChannel;
  deleteError: Error | null;
  deletePending: boolean;
  mediaOptions: LibrarySummary[];
  onClose: () => void;
  onDelete: () => void;
  onSave: (rulePatch: NotificationRulePatch) => void;
  onTest: () => void;
  rule?: NotificationRule;
  saveError: Error | null;
  savePending: boolean;
  testPending: boolean;
}) {
  const [schedule, setSchedule] = useState<ScheduleDraft | null>(() => rule ? scheduleDraft(channel, rule) : null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useEffect(() => {
    setSchedule(rule ? scheduleDraft(channel, rule) : null);
    setConfirmingDelete(false);
  }, [channel.id, rule]);
  const pending = deletePending || savePending || testPending;
  const changed = Boolean(schedule && rule && !sameSchedule(schedule, scheduleDraft(channel, rule)));
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (confirmingDelete || pending || !schedule || !scheduleDraftIsComplete(schedule)) return;
    onSave(schedulePatch(schedule));
  };

  return (
    <DialogFrame
      className={confirmingDelete ? "destructiveActionDialog" : "notificationDialog"}
      onClose={onClose}
      title={confirmingDelete ? "알림 삭제" : "알림 관리"}
    >
      {confirmingDelete ? (
        <DestructiveActionConfirm
          confirmLabel="알림 삭제"
          subject={channel.name}
          description="채널과 연결된 알림 규칙을 삭제합니다. 삭제하면 되돌릴 수 없습니다."
          error={deleteError?.message}
          loading={deletePending}
          loadingLabel="알림 삭제 중"
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={onDelete}
        />
      ) : (
        <form aria-busy={pending} className="notificationSettingsForm" onSubmit={save}>
          <div className="notificationDialogIdentity">
            <div>
              <OverflowText as="strong" tooltip={channel.name}>{channel.name}</OverflowText>
              <OverflowText tooltip={channelDestinationIdentifier(channel)}>{channelDestinationIdentifier(channel)}</OverflowText>
            </div>
            <Switch
              checked={schedule?.enabled ?? false}
              disabled={pending || !rule}
              label={`${channel.name} 활성화`}
              onChange={(event) => setSchedule((current) => current ? { ...current, enabled: event.target.checked } : current)}
            />
          </div>
          {schedule ? (
            <ScheduleFields
              draft={schedule}
              mediaOptions={mediaOptions}
              setDraft={(update) => setSchedule((current) => current ? update(current) : current)}
            />
          ) : <Notice state="error">알림 규칙을 불러오지 못했습니다.</Notice>}
        {saveError && <Notice state="error">{saveError.message}</Notice>}
        <div className="notificationDialogActions">
          <ActionButton variant="danger" className="notificationDeleteButton" disabled={pending} onClick={() => setConfirmingDelete(true)} type="button">
            <FontAwesomeIcon icon={faTrashCan} />삭제
          </ActionButton>
          <div>
            <ActionButton data-dialog-close disabled={pending} type="button">취소</ActionButton>
            <ActionButton disabled={pending} loading={testPending} loadingLabel="전송 중" onClick={onTest} type="button">
              <FontAwesomeIcon icon={faPaperPlane} />테스트
            </ActionButton>
            <ActionButton variant="primary" disabled={pending || !changed || !schedule || !scheduleDraftIsComplete(schedule)} loading={savePending} loadingLabel="저장 중" type="submit">
              <FontAwesomeIcon icon={faFloppyDisk} />변경 저장
            </ActionButton>
          </div>
        </div>
        </form>
      )}
    </DialogFrame>
  );
}

function ScheduleFields({
  draft,
  mediaOptions,
  setDraft
}: {
  draft: ScheduleDraft;
  mediaOptions: LibrarySummary[];
  setDraft: (update: (current: ScheduleDraft) => ScheduleDraft) => void;
}) {
  const availableMedia = mediaOptions.filter((item) => !draft.excludedMediaIds.includes(item.media_id));
  return (
    <div className="notificationScheduleFields">
      <div className="notificationTimingFields">
        <FormField label="알림 방식">{(controlId) => (
          <select className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, deliveryMode: event.target.value as NotificationDeliveryMode }))} value={draft.deliveryMode}>
            <option value="before">일정마다 알림</option>
            <option value="daily_digest">하루 한 번 요약</option>
          </select>
        )}</FormField>
        {draft.deliveryMode === "before" ? (
          <FormField label="알림 시각">{(controlId) => (
            <select className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, leadMinutes: Number(event.target.value) }))} value={draft.leadMinutes}>
              {leadOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          )}</FormField>
        ) : (
          <FormField label="요약 시간">{(controlId) => <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, digestTime: event.target.value }))} type="time" value={draft.digestTime} />}</FormField>
        )}
      </div>

      <details className="notificationExceptions" open={draft.excludedMediaIds.length > 0}>
        <summary>제외 작품{draft.excludedMediaIds.length > 0 && <span>{draft.excludedMediaIds.length}</span>}</summary>
        <div className="notificationExceptionBody">
          <select
            aria-label="제외 작품 추가"
            className="formControl"
            disabled={!availableMedia.length}
            onChange={(event) => {
              const mediaId = Number(event.target.value);
              if (mediaId) setDraft((current) => ({ ...current, excludedMediaIds: [...current.excludedMediaIds, mediaId] }));
              event.target.value = "";
            }}
            value=""
          >
            <option value="">{availableMedia.length ? "알림을 받지 않을 작품 추가…" : "더 추가할 작품이 없습니다"}</option>
            {availableMedia.map((item) => <option key={item.media_id} value={item.media_id}>{item.title} · {mediaTypeLabels[item.media_type as NotificationMediaType]}</option>)}
          </select>
          {draft.excludedMediaIds.length > 0 && (
            <div className="notificationExcludedList">
              {draft.excludedMediaIds.map((mediaId) => {
                const item = mediaOptions.find((candidate) => candidate.media_id === mediaId);
                return (
                  <button key={mediaId} onClick={() => setDraft((current) => ({ ...current, excludedMediaIds: current.excludedMediaIds.filter((id) => id !== mediaId) }))} type="button">
                    <span>{item?.title ?? `작품 ${mediaId}`}</span><FontAwesomeIcon icon={faXmark} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
