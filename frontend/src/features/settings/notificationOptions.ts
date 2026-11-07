import { type PlainMessageKey } from "../../i18n";
import type { LibraryRecord } from "../../types/library";
import type { NotificationMediaType } from "../../types/notifications";

export const leadOptions: Array<[number, PlainMessageKey]> = [
  [0, "settings.notificationLead.atRelease"], [10, "settings.notificationLead.tenMinutes"], [30, "settings.notificationLead.thirtyMinutes"], [60, "settings.notificationLead.oneHour"],
  [180, "settings.notificationLead.threeHours"], [1_440, "settings.notificationLead.oneDay"], [10_080, "settings.notificationLead.oneWeek"]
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
