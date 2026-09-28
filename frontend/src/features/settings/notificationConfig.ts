import type { NotificationChannelCreate, NotificationProvider } from "../../types/notifications";

export type ChannelDraft = {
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

export type ConnectionField = {
  draftKey: keyof ChannelDraft;
  configKey: string;
  label: string;
  placeholder?: string;
  type?: "text" | "url" | "password";
  optional?: boolean;
};

export type ProviderConnectionConfiguration = {
  rows: ConnectionField[][];
  setupUrl?: string;
  defaults?: Partial<ChannelDraft>;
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

const single = (draftKey: keyof ChannelDraft, configKey: string, label: string, setupUrl: string, options: Partial<ConnectionField> = {}): ProviderConnectionConfiguration => ({
  rows: [[{ draftKey, configKey, label, ...options }]], setupUrl
});

export const providerConnectionConfigurations: Partial<Record<NotificationProvider, ProviderConnectionConfiguration>> = {
  discord: single("webhookUrl", "webhook_url", "Discord 웹훅 주소", "https://appriseit.com/services/discord/", { placeholder: "https://discord.com/api/webhooks/…", type: "password" }),
  telegram: { rows: [[
    { draftKey: "botToken", configKey: "bot_token", label: "봇 토큰", placeholder: "BotFather에서 받은 토큰", type: "password" },
    { draftKey: "chatId", configKey: "chat_id", label: "채팅 ID", placeholder: "예: -1001234567890" }
  ]], setupUrl: "https://appriseit.com/services/telegram/" },
  slack: single("webhookUrl", "webhook_url", "Slack 웹훅 주소", "https://appriseit.com/services/slack/", { placeholder: "https://hooks.slack.com/services/…", type: "password" }),
  "google-chat": single("webhookUrl", "webhook_url", "Google Chat 웹훅 주소", "https://appriseit.com/services/googlechat/", { placeholder: "https://chat.googleapis.com/v1/spaces/…", type: "password" }),
  mattermost: single("webhookUrl", "webhook_url", "Mattermost 웹훅 주소", "https://appriseit.com/services/mattermost/", { placeholder: "https://mattermost.example.com/hooks/…", type: "password" }),
  ntfy: { defaults: { serverUrl: "https://ntfy.sh" }, rows: [
    [{ draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://ntfy.sh", type: "url" }, { draftKey: "topic", configKey: "topic", label: "토픽", placeholder: "예: plot_updates" }],
    [{ draftKey: "accessToken", configKey: "token", label: "액세스 토큰 (선택)", type: "password", optional: true }]
  ], setupUrl: "https://appriseit.com/services/ntfy/" },
  gotify: { rows: [[
    { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://gotify.example.com", type: "url" },
    { draftKey: "accessToken", configKey: "token", label: "애플리케이션 토큰", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/gotify/" },
  pushover: { rows: [[
    { draftKey: "userKey", configKey: "user_key", label: "사용자/그룹 키", type: "password" },
    { draftKey: "appToken", configKey: "app_token", label: "애플리케이션 토큰", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/pushover/" },
  pushbullet: single("accessToken", "token", "액세스 토큰", "https://appriseit.com/services/pushbullet/", { type: "password" }),
  "apprise-api": { rows: [[
    { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://notify.example.com", type: "url" },
    { draftKey: "accessToken", configKey: "token", label: "설정 키", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/apprise_api/" },
  apprise: single("serviceUrl", "service_url", "Apprise URL", "https://appriseit.com/services/", { placeholder: "예: discord://…", type: "text" }),
  bark: { defaults: { serverUrl: "https://api.day.app" }, rows: [[
    { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://api.day.app", type: "url" },
    { draftKey: "accessToken", configKey: "device_key", label: "기기 키", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/bark/" },
  chanify: single("accessToken", "token", "토큰", "https://appriseit.com/services/chanify/", { type: "password" }),
  guilded: single("webhookUrl", "webhook_url", "웹훅 주소", "https://appriseit.com/services/guilded/", { placeholder: "https://media.guilded.gg/webhooks/…", type: "password" }),
  "home-assistant": { rows: [
    [{ draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://home.example.com", type: "url" }, { draftKey: "accessToken", configKey: "access_token", label: "장기 액세스 토큰", type: "password" }],
    [{ draftKey: "target", configKey: "target", label: "전송 대상 (선택)", placeholder: "예: mobile_app_phone", optional: true }]
  ], setupUrl: "https://appriseit.com/services/homeassistant/" },
  ifttt: { rows: [[
    { draftKey: "accessToken", configKey: "webhook_key", label: "웹훅 키", type: "password" },
    { draftKey: "eventName", configKey: "event", label: "이벤트 이름", placeholder: "예: plot_release" }
  ]], setupUrl: "https://appriseit.com/services/ifttt/" },
  matrix: { rows: [
    [{ draftKey: "serverUrl", configKey: "server_url", label: "홈서버 주소", placeholder: "https://matrix.example.com", type: "url" }, { draftKey: "accessToken", configKey: "access_token", label: "액세스 토큰", type: "password" }],
    [{ draftKey: "roomId", configKey: "room", label: "룸 ID 또는 별칭", placeholder: "예: #plot:matrix.example.com" }]
  ], setupUrl: "https://appriseit.com/services/matrix/" },
  "rocket-chat": single("webhookUrl", "webhook_url", "수신 웹훅 주소", "https://appriseit.com/services/rocketchat/", { placeholder: "https://chat.example.com/hooks/…", type: "password" }),
  "synology-chat": { rows: [[
    { draftKey: "serverUrl", configKey: "server_url", label: "서버 주소", placeholder: "https://chat.example.com", type: "url" },
    { draftKey: "accessToken", configKey: "token", label: "수신 웹훅 토큰", type: "password" }
  ]], setupUrl: "https://appriseit.com/services/synology_chat/" },
  webex: { rows: [[
    { draftKey: "accessToken", configKey: "access_token", label: "봇 액세스 토큰", type: "password" },
    { draftKey: "roomId", configKey: "room_id", label: "룸 ID" }
  ]], setupUrl: "https://appriseit.com/services/wxteams/" }
};

export function emptyChannelDraft(provider: NotificationProvider = "discord"): ChannelDraft {
  const draft: ChannelDraft = {
    name: providerOptions.find(([value]) => value === provider)?.[1] ?? "알림",
    webhookUrl: "", botToken: "", chatId: "", serverUrl: "", topic: "", accessToken: "",
    appToken: "", userKey: "", smtpHost: "", smtpPort: "587", security: "starttls",
    username: "", password: "", fromEmail: "", toEmail: "", target: "", eventName: "",
    roomId: "", serviceUrl: ""
  };
  return { ...draft, ...providerConnectionConfigurations[provider]?.defaults };
}

/** Whether anything was typed beyond the provider's defaults; picking a provider alone is not input. */
export function channelDraftTouched(provider: NotificationProvider, draft: ChannelDraft) {
  const empty = emptyChannelDraft(provider);
  return (Object.keys(empty) as Array<keyof ChannelDraft>).some((key) => draft[key].trim() !== empty[key].trim());
}

export function channelDraftIsComplete(provider: NotificationProvider, draft: ChannelDraft) {
  if (!draft.name.trim()) return false;
  const connection = providerConnectionConfigurations[provider];
  if (connection) return connection.rows.flat().every((field) => field.optional || Boolean(draft[field.draftKey].trim()));
  return Boolean(draft.smtpHost.trim() && draft.smtpPort.trim() && draft.fromEmail.trim() && draft.toEmail.trim()
    && Boolean(draft.username.trim()) === Boolean(draft.password.trim()));
}

export function channelPayload(provider: NotificationProvider, draft: ChannelDraft): NotificationChannelCreate {
  const connection = providerConnectionConfigurations[provider];
  const config = connection
    ? Object.fromEntries(connection.rows.flat().map((field) => [field.configKey, draft[field.draftKey].trim()]))
    : {
        smtp_host: draft.smtpHost.trim(), smtp_port: Number(draft.smtpPort), security: draft.security,
        username: draft.username.trim(), password: draft.password,
        from_email: draft.fromEmail.trim(), to_email: draft.toEmail.trim()
      };
  return { name: draft.name.trim(), provider, enabled: true, config };
}
