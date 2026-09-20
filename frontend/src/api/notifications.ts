import type { NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationRule, NotificationRuleCreate, NotificationRulePatch } from "../types/notifications";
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
export function listNotificationRules(): Promise<NotificationRule[]> { return apiFetch("/api/notifications/rules"); }
export function createNotificationRule(payload: NotificationRuleCreate): Promise<NotificationRule> {
  return apiFetch("/api/notifications/rules", { method: "POST", body: JSON.stringify(payload) });
}
export function updateNotificationRule(ruleId: number, patch: NotificationRulePatch): Promise<NotificationRule> {
  return apiFetch(`/api/notifications/rules/${ruleId}`, { method: "PATCH", body: JSON.stringify(patch) });
}
export function deleteNotificationRule(ruleId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/notifications/rules/${ruleId}`, { method: "DELETE" }); }
export function setNotificationEnabled(channelId: number, enabled: boolean, ruleId?: number, rulePatch?: NotificationRulePatch): Promise<{ channel: NotificationChannel; rule: NotificationRule | null }> {
  return apiFetch(`/api/notifications/channels/${channelId}/enabled`, {
    method: "POST", body: JSON.stringify({ enabled, rule_id: ruleId ?? null, rule_patch: rulePatch })
  });
}
