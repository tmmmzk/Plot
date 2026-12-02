import type { ExcludedNotificationMedia, NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationSettings, NotificationSettingsPatch } from "../types/notifications";
import { apiFetch } from "./client";

export function listNotificationChannels(): Promise<NotificationChannel[]> { return apiFetch("/api/notifications/channels"); }
export function createNotificationChannel(payload: NotificationChannelCreate): Promise<NotificationChannel> {
  return apiFetch("/api/notifications/channels", { method: "POST", body: JSON.stringify(payload) });
}
export function updateNotificationChannel(channelId: number, patch: NotificationChannelPatch): Promise<NotificationChannel> {
  return apiFetch(`/api/notifications/channels/${channelId}`, { method: "PATCH", body: JSON.stringify(patch) });
}
export function deleteNotificationChannel(channelId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/notifications/channels/${channelId}`, { method: "DELETE" }); }
export function testNotificationChannel(channelId: number): Promise<NotificationChannel> { return apiFetch(`/api/notifications/channels/${channelId}/test`, { method: "POST" }, 30_000); }
export function getNotificationSettings(): Promise<NotificationSettings> { return apiFetch("/api/notifications/settings"); }
export function updateNotificationSettings(patch: NotificationSettingsPatch): Promise<NotificationSettings> {
  return apiFetch("/api/notifications/settings", { method: "PATCH", body: JSON.stringify(patch) });
}
export function listExcludedNotificationMedia(): Promise<ExcludedNotificationMedia[]> { return apiFetch("/api/notifications/settings/excluded"); }
export function excludeNotificationMedia(mediaId: number): Promise<ExcludedNotificationMedia[]> {
  return apiFetch("/api/notifications/settings/excluded", { method: "POST", body: JSON.stringify({ media_id: mediaId }) });
}
export function includeNotificationMedia(mediaId: number): Promise<ExcludedNotificationMedia[]> {
  return apiFetch(`/api/notifications/settings/excluded/${mediaId}`, { method: "DELETE" });
}
