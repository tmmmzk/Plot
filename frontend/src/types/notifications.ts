export type NotificationProvider = "discord" | "telegram" | "email" | "ntfy" | "slack" | "google-chat" | "mattermost" | "gotify" | "pushover" | "pushbullet" | "apprise-api" | "apprise" | "bark" | "chanify" | "guilded" | "home-assistant" | "ifttt" | "matrix" | "rocket-chat" | "synology-chat" | "webex";
export type NotificationDeliveryMode = "before" | "daily_digest";
export type NotificationEventKind = "episode" | "release";
export type NotificationMediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book";
export type NotificationTrackingStatus = "planned" | "in_progress" | "completed";
export type NotificationChannel = {
  id: number; name: string; provider: NotificationProvider; provider_label: string; enabled: boolean;
  destination_label: string; settings: Record<string, string | number | boolean>; rule_count: number;
  last_tested_at: string | null; last_test_success: boolean | null; last_error: string; created_at: string; updated_at: string;
};
export type NotificationChannelCreate = { name: string; provider: NotificationProvider; enabled: boolean; config: Record<string, string | number> };
export type NotificationChannelPatch = Partial<Omit<NotificationChannelCreate, "config">> & { config?: Record<string, string | number> };
export type NotificationRule = {
  id: number; name: string; channel_id: number; channel_name: string; enabled: boolean;
  delivery_mode: NotificationDeliveryMode; delivery_mode_label: string; lead_minutes: number;
  include_date_only: boolean; date_only_time: string; digest_time: string; digest_days_ahead: number;
  media_types: NotificationMediaType[]; event_kinds: NotificationEventKind[];
  tracking_statuses: NotificationTrackingStatus[]; excluded_media_ids: number[]; created_at: string; updated_at: string;
};
export type NotificationRuleCreate = Omit<NotificationRule, "id" | "channel_name" | "delivery_mode_label" | "created_at" | "updated_at">;
export type NotificationRulePatch = Partial<Omit<NotificationRuleCreate, "channel_id">> & { channel_id?: number };
