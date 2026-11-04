import type { NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationProvider } from "../../types/notifications";

/** Connection input keyed by the server's config keys (`CHANNEL_CONFIG_KEYS` in notifications/config.py). */
export type ChannelDraft = Record<string, string>;

type ConnectionField = {
  key: string;
  label: string;
  placeholder?: string;
  type?: "text" | "url" | "password" | "email" | "number";
  min?: number;
  max?: number;
  optional?: boolean;
  options?: Array<[string, string]>;
};

type ProviderConnectionConfiguration = {
  rows: ConnectionField[][];
  setupUrl: string;
  defaults?: ChannelDraft;
  /** Fields that are optional together: fill both or leave both empty. */
  requiredTogether?: [string, string];
};

export const providerOptions: Array<[NotificationProvider, string]> = [
  ["discord", "Discord"], ["telegram", "Telegram"], ["slack", "Slack"],
  ["google-chat", "Google Chat"], ["mattermost", "Mattermost"], ["ntfy", "ntfy"],
  ["gotify", "Gotify"], ["pushover", "Pushover"], ["pushbullet", "Pushbullet"],
  ["apprise-api", "Apprise API"], ["bark", "Bark"], ["chanify", "Chanify"],
  ["guilded", "Guilded"], ["home-assistant", "Home Assistant"], ["ifttt", "IFTTT"],
  ["matrix", "Matrix"], ["rocket-chat", "Rocket.Chat"], ["synology-chat", "Synology Chat"],
  ["webex", "Webex"], ["email", "이메일"], ["apprise", "Apprise URL"]
];

const single = (key: string, label: string, setupUrl: string, options: Partial<ConnectionField> = {}): ProviderConnectionConfiguration => ({
  rows: [[{ key, label, ...options }]], setupUrl
});

export const providerConnectionConfigurations: Record<NotificationProvider, ProviderConnectionConfiguration> = {
  discord: single("webhook_url", "Discord 웹훅 주소", "https://appriseit.com/services/discord/", { placeholder: "https://discord.com/api/webhooks/…", type: "password" }),
  telegram: { rows: [[
    { key: "bot_token", label: "봇 토큰", placeholder: "BotFather에서 받은 토큰", type: "password" },
    { key: "chat_id", label: "채팅 ID", placeholder: "예: -1001234567890" }
  ]], setupUrl: "https://appriseit.com/services/telegram/" },
  slack: single("webhook_url", "Slack 웹훅 주소", "https://appriseit.com/services/slack/", { placeholder: "https://hooks.slack.com/services/…", type: "password" }),
  "google-chat": single("webhook_url", "Google Chat 웹훅 주소", "https://appriseit.com/services/googlechat/", { placeholder: "https://chat.googleapis.com/v1/spaces/…", type: "password" }),
  mattermost: single("webhook_url", "Mattermost 웹훅 주소", "https://appriseit.com/services/mattermost/", { placeholder: "https://mattermost.example.com/hooks/…", type: "password" }),
  ntfy: { defaults: { server_url: "https://ntfy.sh" }, rows: [
    [{ key: "server_url", label: "서버 주소", placeholder: "https://ntfy.sh", type: "url" }, { key: "topic", label: "토픽", placeholder: "예: plot_updates" }],
    [{ key: "token", label: "액세스 토큰 (선택)", type: "password", optional: true }]
  ], setupUrl: "https://appriseit.com/services/ntfy/" },
  gotify: { rows: [[
    { key: "server_url", label: "서버 주소", placeholder: "https://gotify.example.com", type: "url" },
    { key: "token", label: "애플리케이션 토큰", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/gotify/" },
  pushover: { rows: [[
    { key: "user_key", label: "사용자/그룹 키", type: "password" },
    { key: "app_token", label: "애플리케이션 토큰", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/pushover/" },
  pushbullet: single("token", "액세스 토큰", "https://appriseit.com/services/pushbullet/", { type: "password" }),
  "apprise-api": { rows: [[
    { key: "server_url", label: "서버 주소", placeholder: "https://notify.example.com", type: "url" },
    { key: "token", label: "설정 키", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/apprise_api/" },
  apprise: single("service_url", "Apprise URL", "https://appriseit.com/services/", { placeholder: "예: discord://…", type: "text" }),
  bark: { defaults: { server_url: "https://api.day.app" }, rows: [[
    { key: "server_url", label: "서버 주소", placeholder: "https://api.day.app", type: "url" },
    { key: "device_key", label: "기기 키", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/bark/" },
  chanify: single("token", "토큰", "https://appriseit.com/services/chanify/", { type: "password" }),
  guilded: single("webhook_url", "웹훅 주소", "https://appriseit.com/services/guilded/", { placeholder: "https://media.guilded.gg/webhooks/…", type: "password" }),
  "home-assistant": { rows: [
    [{ key: "server_url", label: "서버 주소", placeholder: "https://home.example.com", type: "url" }, { key: "access_token", label: "장기 액세스 토큰", type: "password" }],
    [{ key: "target", label: "전송 대상 (선택)", placeholder: "예: mobile_app_phone", optional: true }]
  ], setupUrl: "https://appriseit.com/services/homeassistant/" },
  ifttt: { rows: [[
    { key: "webhook_key", label: "웹훅 키", type: "password" },
    { key: "event", label: "이벤트 이름", placeholder: "예: plot_release" }
  ]], setupUrl: "https://appriseit.com/services/ifttt/" },
  matrix: { rows: [
    [{ key: "server_url", label: "홈서버 주소", placeholder: "https://matrix.example.com", type: "url" }, { key: "access_token", label: "액세스 토큰", type: "password" }],
    [{ key: "room", label: "룸 ID 또는 별칭", placeholder: "예: #plot:matrix.example.com" }]
  ], setupUrl: "https://appriseit.com/services/matrix/" },
  "rocket-chat": single("webhook_url", "수신 웹훅 주소", "https://appriseit.com/services/rocketchat/", { placeholder: "https://chat.example.com/hooks/…", type: "password" }),
  "synology-chat": { rows: [[
    { key: "server_url", label: "서버 주소", placeholder: "https://chat.example.com", type: "url" },
    { key: "token", label: "수신 웹훅 토큰", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/synology_chat/" },
  webex: { rows: [[
    { key: "access_token", label: "봇 액세스 토큰", type: "password" },
    { key: "room_id", label: "룸 ID" }
  ]], setupUrl: "https://appriseit.com/services/wxteams/" },
  email: { defaults: { smtp_port: "587", security: "starttls" }, requiredTogether: ["username", "password"], rows: [
    [
      { key: "smtp_host", label: "SMTP 서버", placeholder: "smtp.example.com" },
      { key: "smtp_port", label: "포트", type: "number", min: 1, max: 65535 },
      { key: "security", label: "보안", options: [["starttls", "STARTTLS"], ["ssl", "SSL/TLS"], ["none", "사용 안 함"]] }
    ],
    [
      { key: "username", label: "사용자 이름", optional: true },
      { key: "password", label: "비밀번호", type: "password", optional: true }
    ],
    [{ key: "from_email", label: "보내는 이메일", type: "email" }, { key: "to_email", label: "받는 이메일", type: "email" }]
  ], setupUrl: "https://appriseit.com/services/email/" }
};

const connectionFields = (provider: NotificationProvider) => providerConnectionConfigurations[provider].rows.flat();

export function emptyChannelDraft(provider: NotificationProvider = "discord"): ChannelDraft {
  const draft = Object.fromEntries(connectionFields(provider).map((field) => [field.key, ""]));
  return { ...draft, ...providerConnectionConfigurations[provider].defaults };
}

/** Whether anything was typed beyond the provider's defaults; picking a provider alone is not input. */
export function channelDraftTouched(provider: NotificationProvider, draft: ChannelDraft) {
  const empty = emptyChannelDraft(provider);
  return Object.keys(empty).some((key) => draft[key].trim() !== empty[key].trim());
}

export function channelDraftIsComplete(provider: NotificationProvider, draft: ChannelDraft) {
  const together = providerConnectionConfigurations[provider].requiredTogether;
  if (together && Boolean(draft[together[0]].trim()) !== Boolean(draft[together[1]].trim())) return false;
  return connectionFields(provider).every((field) => field.optional || Boolean(draft[field.key].trim()));
}

/** The channel name is not asked for; it is the provider's name. */
export function channelPayload(provider: NotificationProvider, draft: ChannelDraft): NotificationChannelCreate {
  const name = providerOptions.find(([value]) => value === provider)?.[1] ?? "알림";
  const config = Object.fromEntries(connectionFields(provider).map((field) => [field.key, draft[field.key].trim()]));
  return { name, provider, enabled: true, config };
}

/** Keys naming where and how a channel's secrets are sent (`ADDRESS_CONFIG_KEYS` in notifications/config.py).
 * Compared as typed, as the server does, so both always agree on whether the address changed. */
export const addressConfigKeys = ["server_url", "smtp_host", "smtp_port", "security"];

/** Stored secrets of a channel; they never come back from the server, and left blank they stay as they are,
 * unless cleared. Once the server address is changed none stay, so they are typed again for the new server. */
export function keptSecretKeys(channel: NotificationChannel, draft: ChannelDraft, cleared: ReadonlySet<string> = new Set()) {
  const addressChanged = addressConfigKeys.some((key) => key in channel.config && draft[key]?.trim() !== String(channel.config[key]));
  return new Set(addressChanged ? [] : channel.stored_secrets.filter((key) => !cleared.has(key)));
}

/** The edit form starts from the stored connection, with the secrets blank. */
export function channelEditDraft(channel: NotificationChannel): ChannelDraft {
  return Object.fromEntries(connectionFields(channel.provider).map((field) => [field.key, String(channel.config[field.key] ?? "")]));
}

/** Like `channelDraftIsComplete`, but a stored secret counts as filled. Fields required together are left to the server. */
export function channelEditIsComplete(channel: NotificationChannel, draft: ChannelDraft, cleared?: ReadonlySet<string>) {
  const kept = keptSecretKeys(channel, draft, cleared);
  return connectionFields(channel.provider).every((field) => field.optional || kept.has(field.key) || Boolean(draft[field.key].trim()));
}

/** Stored secrets the edit no longer uses because the server address changed; left blank, they are cleared. */
export function droppedSecretKeys(channel: NotificationChannel, draft: ChannelDraft) {
  const kept = keptSecretKeys(channel, draft);
  return new Set(channel.stored_secrets.filter((key) => !kept.has(key)));
}

export function channelEditPayload(channel: NotificationChannel, name: string, draft: ChannelDraft, cleared: ReadonlySet<string> = new Set()): NotificationChannelPatch {
  const config = Object.fromEntries(connectionFields(channel.provider).map((field) => [field.key, draft[field.key].trim()]));
  return { name: name.trim(), config, ...(cleared.size ? { clear_secrets: [...cleared] } : {}) };
}
