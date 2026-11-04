export type NotificationProvider = "discord" | "telegram" | "email" | "ntfy" | "slack" | "google-chat" | "mattermost" | "gotify" | "pushover" | "pushbullet" | "apprise-api" | "apprise" | "bark" | "chanify" | "guilded" | "home-assistant" | "ifttt" | "matrix" | "rocket-chat" | "synology-chat" | "webex";
export type NotificationMediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book";
export type NotificationChannel = {
  id: number; name: string; provider: NotificationProvider; provider_label: string; enabled: boolean; destination_label: string;
  last_tested_at: string | null; last_test_success: boolean | null; last_error: string; created_at: string; updated_at: string;
};
export type NotificationChannelCreate = { name: string; provider: NotificationProvider; enabled: boolean; config: Record<string, string> };
// What the user is notified of; every channel sends the same.
export type NotificationSettings = {
  release_enabled: boolean; lead_minutes: number; digest_enabled: boolean; digest_time: string; excluded_media_ids: number[];
};
export type NotificationSettingsPatch = Partial<NotificationSettings>;
