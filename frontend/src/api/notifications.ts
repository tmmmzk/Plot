import type { NotificationChannel, NotificationChannelCreate, NotificationSettings, NotificationSettingsPatch } from "../types/notifications";
import { apiFetch } from "./client";

export function listNotificationChannels(): Promise<NotificationChannel[]> { return apiFetch("/api/notifications/channels"); }
export function createNotificationChannel(payload: NotificationChannelCreate): Promise<NotificationChannel> {
  return apiFetch("/api/notifications/channels", { method: "POST", body: JSON.stringify(payload) });
}
export function updateNotificationChannel(channelId: number, enabled: boolean): Promise<NotificationChannel> {
  return apiFetch(`/api/notifications/channels/${channelId}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
}
export function deleteNotificationChannel(channelId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/notifications/channels/${channelId}`, { method: "DELETE" }); }
export function testNotificationChannel(channelId: number): Promise<NotificationChannel> { return apiFetch(`/api/notifications/channels/${channelId}/test`, { method: "POST" }, 30_000); }
export function getNotificationSettings(): Promise<NotificationSettings> { return apiFetch("/api/notifications/settings"); }
export function updateNotificationSettings(patch: NotificationSettingsPatch): Promise<NotificationSettings> {
  return apiFetch("/api/notifications/settings", { method: "PATCH", body: JSON.stringify(patch) });
}
