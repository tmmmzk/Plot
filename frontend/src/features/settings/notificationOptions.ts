import type { LibraryRecord } from "../../types/library";
import type { NotificationMediaType } from "../../types/notifications";

export const leadOptions: Array<[number, string]> = [
  [0, "일정 시각"], [10, "10분 전"], [30, "30분 전"], [60, "1시간 전"],
  [180, "3시간 전"], [1_440, "1일 전"], [10_080, "1주 전"]
];

const notificationMediaTypes: NotificationMediaType[] = ["movie", "tv", "anime", "manga", "game", "book"];

export function latestNotificationMedia(library: LibraryRecord[] | undefined) {
  const byMedia = new Map<number, LibraryRecord>();
  for (const row of library ?? []) {
    if (row.scope.season_number !== null || !notificationMediaTypes.includes(row.item.classification.effective)) continue;
    const current = byMedia.get(row.item.id);
    if (!current || row.scope.playthrough > current.scope.playthrough || (row.scope.playthrough === current.scope.playthrough && row.id > current.id)) byMedia.set(row.item.id, row);
  }
  return [...byMedia.values()].sort((left, right) => left.item.title.localeCompare(right.item.title));
}
