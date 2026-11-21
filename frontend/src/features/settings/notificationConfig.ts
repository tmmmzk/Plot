import type { PlainMessageKey, Translate } from "../../i18n";
import type { NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationProvider } from "../../types/notifications";

type ConnectionText = string | { key: PlainMessageKey };

export function connectionText(t: Translate, text: ConnectionText) {
  return typeof text === "string" ? text : t(text.key);
}

/** Connection input keyed by the server's config keys (`CHANNEL_CONFIG_KEYS` in notifications/config.py). */
export type ChannelDraft = Record<string, string>;

type ConnectionField = {
  key: string;
  label: ConnectionText;
  placeholder?: ConnectionText;
  type?: "text" | "url" | "password" | "email" | "number";
  min?: number;
  max?: number;
  optional?: boolean;
  options?: Array<[string, ConnectionText]>;
};

type ProviderConnectionConfiguration = {
  rows: ConnectionField[][];
  setupUrl: string;
  defaults?: ChannelDraft;
  /** Fields that are optional together: fill both or leave both empty. */
  requiredTogether?: [string, string];
};

export const providerOptions: Array<[NotificationProvider, ConnectionText]> = [
  ["discord", "Discord"], ["telegram", "Telegram"], ["slack", "Slack"],
  ["google-chat", "Google Chat"], ["mattermost", "Mattermost"], ["ntfy", "ntfy"],
  ["gotify", "Gotify"], ["pushover", "Pushover"], ["pushbullet", "Pushbullet"],
  ["apprise-api", "Apprise API"], ["bark", "Bark"], ["chanify", "Chanify"],
  ["guilded", "Guilded"], ["home-assistant", "Home Assistant"], ["ifttt", "IFTTT"],
  ["matrix", "Matrix"], ["rocket-chat", "Rocket.Chat"], ["synology-chat", "Synology Chat"],
  ["webex", "Webex"], ["email", { key: "settings.notificationConfig.email" }], ["apprise", "Apprise URL"]
];

const single = (key: string, label: ConnectionText, setupUrl: string, options: Partial<ConnectionField> = {}): ProviderConnectionConfiguration => ({
  rows: [[{ key, label, ...options }]], setupUrl
});

export const providerConnectionConfigurations: Record<NotificationProvider, ProviderConnectionConfiguration> = {
  discord: single("webhook_url", { key: "settings.notificationConfig.discordWebhook" }, "https://appriseit.com/services/discord/", { placeholder: "https://discord.com/api/webhooks/…", type: "password" }),
  telegram: { rows: [[
    { key: "bot_token", label: { key: "settings.notificationConfig.botToken" }, placeholder: { key: "settings.notificationConfig.botTokenPlaceholder" }, type: "password" },
    { key: "chat_id", label: { key: "settings.notificationConfig.chatId" }, placeholder: { key: "settings.notificationConfig.chatIdPlaceholder" } }
  ]], setupUrl: "https://appriseit.com/services/telegram/" },
  slack: single("webhook_url", { key: "settings.notificationConfig.slackWebhook" }, "https://appriseit.com/services/slack/", { placeholder: "https://hooks.slack.com/services/…", type: "password" }),
  "google-chat": single("webhook_url", { key: "settings.notificationConfig.googleChatWebhook" }, "https://appriseit.com/services/googlechat/", { placeholder: "https://chat.googleapis.com/v1/spaces/…", type: "password" }),
  mattermost: single("webhook_url", { key: "settings.notificationConfig.mattermostWebhook" }, "https://appriseit.com/services/mattermost/", { placeholder: "https://mattermost.example.com/hooks/…", type: "password" }),
  ntfy: { defaults: { server_url: "https://ntfy.sh" }, rows: [
    [{ key: "server_url", label: { key: "settings.notificationConfig.serverUrl" }, placeholder: "https://ntfy.sh", type: "url" }, { key: "topic", label: { key: "settings.notificationConfig.topic" }, placeholder: { key: "settings.notificationConfig.topicPlaceholder" } }],
    [{ key: "token", label: { key: "settings.notificationConfig.optionalAccessToken" }, type: "password", optional: true }]
  ], setupUrl: "https://appriseit.com/services/ntfy/" },
  gotify: { rows: [[
    { key: "server_url", label: { key: "settings.notificationConfig.serverUrl" }, placeholder: "https://gotify.example.com", type: "url" },
    { key: "token", label: { key: "settings.notificationConfig.applicationToken" }, type: "password" }
  ]], setupUrl: "https://appriseit.com/services/gotify/" },
  pushover: { rows: [[
    { key: "user_key", label: { key: "settings.notificationConfig.userKey" }, type: "password" },
    { key: "app_token", label: { key: "settings.notificationConfig.applicationToken" }, type: "password" }
  ]], setupUrl: "https://appriseit.com/services/pushover/" },
  pushbullet: single("token", { key: "settings.notificationConfig.accessToken" }, "https://appriseit.com/services/pushbullet/", { type: "password" }),
  "apprise-api": { rows: [[
    { key: "server_url", label: { key: "settings.notificationConfig.serverUrl" }, placeholder: "https://notify.example.com", type: "url" },
    { key: "token", label: { key: "settings.notificationConfig.configKey" }, type: "password" }
  ]], setupUrl: "https://appriseit.com/services/apprise_api/" },
  apprise: single("service_url", "Apprise URL", "https://appriseit.com/services/", { placeholder: { key: "settings.notificationConfig.apprisePlaceholder" }, type: "text" }),
  bark: { defaults: { server_url: "https://api.day.app" }, rows: [[
    { key: "server_url", label: { key: "settings.notificationConfig.serverUrl" }, placeholder: "https://api.day.app", type: "url" },
    { key: "device_key", label: { key: "settings.notificationConfig.deviceKey" }, type: "password" }
  ]], setupUrl: "https://appriseit.com/services/bark/" },
  chanify: single("token", { key: "settings.notificationConfig.token" }, "https://appriseit.com/services/chanify/", { type: "password" }),
  guilded: single("webhook_url", { key: "settings.notificationConfig.webhook" }, "https://appriseit.com/services/guilded/", { placeholder: "https://media.guilded.gg/webhooks/…", type: "password" }),
  "home-assistant": { rows: [
    [{ key: "server_url", label: { key: "settings.notificationConfig.serverUrl" }, placeholder: "https://home.example.com", type: "url" }, { key: "access_token", label: { key: "settings.notificationConfig.longLivedToken" }, type: "password" }],
    [{ key: "target", label: { key: "settings.notificationConfig.optionalTarget" }, placeholder: { key: "settings.notificationConfig.targetPlaceholder" }, optional: true }]
  ], setupUrl: "https://appriseit.com/services/homeassistant/" },
  ifttt: { rows: [[
    { key: "webhook_key", label: { key: "settings.notificationConfig.webhookKey" }, type: "password" },
    { key: "event", label: { key: "settings.notificationConfig.event" }, placeholder: { key: "settings.notificationConfig.eventPlaceholder" } }
  ]], setupUrl: "https://appriseit.com/services/ifttt/" },
  matrix: { rows: [
    [{ key: "server_url", label: { key: "settings.notificationConfig.homeServer" }, placeholder: "https://matrix.example.com", type: "url" }, { key: "access_token", label: { key: "settings.notificationConfig.accessToken" }, type: "password" }],
    [{ key: "room", label: { key: "settings.notificationConfig.roomAlias" }, placeholder: { key: "settings.notificationConfig.roomPlaceholder" } }]
  ], setupUrl: "https://appriseit.com/services/matrix/" },
  "rocket-chat": single("webhook_url", { key: "settings.notificationConfig.incomingWebhook" }, "https://appriseit.com/services/rocketchat/", { placeholder: "https://chat.example.com/hooks/…", type: "password" }),
  "synology-chat": { rows: [[
    { key: "server_url", label: { key: "settings.notificationConfig.serverUrl" }, placeholder: "https://chat.example.com", type: "url" },
    { key: "token", label: { key: "settings.notificationConfig.incomingWebhookToken" }, type: "password" }
  ]], setupUrl: "https://appriseit.com/services/synology_chat/" },
  webex: { rows: [[
    { key: "access_token", label: { key: "settings.notificationConfig.botAccessToken" }, type: "password" },
    { key: "room_id", label: { key: "settings.notificationConfig.room" } }
  ]], setupUrl: "https://appriseit.com/services/wxteams/" },
  email: { defaults: { smtp_port: "587", security: "starttls" }, requiredTogether: ["username", "password"], rows: [
    [
      { key: "smtp_host", label: { key: "settings.notificationConfig.smtpHost" }, placeholder: "smtp.example.com" },
      { key: "smtp_port", label: { key: "settings.notificationConfig.port" }, type: "number", min: 1, max: 65535 },
      { key: "security", label: { key: "settings.notificationConfig.security" }, options: [["starttls", "STARTTLS"], ["ssl", "SSL/TLS"], ["none", { key: "settings.notificationConfig.noSecurity" }]] }
    ],
    [
      { key: "username", label: { key: "settings.notificationConfig.username" }, optional: true },
      { key: "password", label: { key: "settings.notificationConfig.password" }, type: "password", optional: true }
    ],
    [{ key: "from_email", label: { key: "settings.notificationConfig.fromEmail" }, type: "email" }, { key: "to_email", label: { key: "settings.notificationConfig.toEmail" }, type: "email" }]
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
export function channelPayload(t: Translate, provider: NotificationProvider, draft: ChannelDraft): NotificationChannelCreate {
  const name = connectionText(t, providerOptions.find(([value]) => value === provider)?.[1] ?? t("settings.notificationConfig.fallbackName"));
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
