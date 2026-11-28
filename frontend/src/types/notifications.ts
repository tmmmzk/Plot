export type NotificationProvider = "discord" | "telegram" | "email" | "ntfy" | "slack" | "google-chat" | "mattermost" | "gotify" | "pushover" | "pushbullet" | "apprise-api" | "apprise" | "bark" | "chanify" | "guilded" | "home-assistant" | "ifttt" | "matrix" | "rocket-chat" | "synology-chat" | "webex";
export type NotificationMediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book";
export type NotificationChannel = {
  id: number; name: string; provider: NotificationProvider; provider_label: string; enabled: boolean; destination_label: string;
  /** The stored connection without its secrets, which never leave the server. */
  config: Record<string, string | number>;
  /** Secrets with a stored value; left blank when editing, they stay as they are. */
  stored_secrets: string[];
  last_tested_at: string | null; last_test_success: boolean | null; last_error: string; created_at: string; updated_at: string;
};
export type NotificationChannelCreate = { name: string; provider: NotificationProvider; enabled: boolean; config: Record<string, string> };
/** A secret left blank in `config` keeps the stored one, unless it is in `clear_secrets`. */
export type NotificationChannelPatch = Partial<Pick<NotificationChannelCreate, "name" | "enabled" | "config">> & { clear_secrets?: string[] };
// What the user is notified of; every channel sends the same.
export type NotificationSettings = {
  release_enabled: boolean; lead_minutes: number; digest_enabled: boolean; digest_time: string;
  /** The works left out of notifications with their titles, kept for a work since taken out of the library. */
  excluded_media: Array<{ id: number; title: string }>;
};
export type NotificationSettingsPatch = Partial<Omit<NotificationSettings, "excluded_media">>;
