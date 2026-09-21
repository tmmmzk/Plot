import type { LibrarySummary } from "../../types/library";
import type { NotificationChannel, NotificationMediaType, NotificationRule, NotificationRulePatch } from "../../types/notifications";

export type ScheduleDraft = {
  enabled: boolean;
  deliveryMode: NotificationRule["delivery_mode"];
  leadMinutes: number;
  digestTime: string;
  excludedMediaIds: number[];
};

export const leadOptions: Array<[number, string]> = [
  [0, "일정 시각"], [10, "10분 전"], [30, "30분 전"], [60, "1시간 전"],
  [180, "3시간 전"], [1_440, "1일 전"], [10_080, "1주 전"]
];

const notificationMediaTypes: NotificationMediaType[] = ["movie", "tv", "anime", "manga", "game", "book"];

export function createScheduleDraft(channel: Pick<NotificationChannel, "enabled">, rule: NotificationRule): ScheduleDraft {
  return {
    enabled: channel.enabled && rule.enabled,
    deliveryMode: rule.delivery_mode,
    leadMinutes: rule.lead_minutes,
    digestTime: rule.digest_time.slice(0, 5),
    excludedMediaIds: [...rule.excluded_media_ids]
  };
}

export function scheduleDraftIsComplete(draft: ScheduleDraft) {
  return draft.deliveryMode !== "daily_digest" || Boolean(draft.digestTime);
}

export function schedulePatch(draft: ScheduleDraft): NotificationRulePatch {
  return {
    enabled: draft.enabled, delivery_mode: draft.deliveryMode, lead_minutes: draft.leadMinutes,
    digest_time: draft.digestTime, digest_days_ahead: 0, excluded_media_ids: draft.excludedMediaIds
  };
}

export function sameSchedule(left: ScheduleDraft, right: ScheduleDraft) {
  return left.enabled === right.enabled
    && left.deliveryMode === right.deliveryMode
    && left.leadMinutes === right.leadMinutes
    && left.digestTime === right.digestTime
    && left.excludedMediaIds.length === right.excludedMediaIds.length
    && left.excludedMediaIds.every((mediaId, index) => mediaId === right.excludedMediaIds[index]);
}

export function latestNotificationMedia(library: LibrarySummary[] | undefined) {
  const byMedia = new Map<number, LibrarySummary>();
  for (const item of library ?? []) {
    if (item.season_number !== null || !notificationMediaTypes.includes(item.media_type as NotificationMediaType)) continue;
    const current = byMedia.get(item.media_id);
    if (!current || item.playthrough > current.playthrough || (item.playthrough === current.playthrough && item.id > current.id)) byMedia.set(item.media_id, item);
  }
  return [...byMedia.values()].sort((left, right) => left.title.localeCompare(right.title));
}
