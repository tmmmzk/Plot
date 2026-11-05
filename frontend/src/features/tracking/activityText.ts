import { type Translate } from "../../i18n";
import { formatDate } from "../../lib/format";
import { getProgressUnit } from "../../lib/librarySelectors";
import { getStatusLabel } from "../../lib/mediaDefinitions";
import type { TrackingEvent } from "../../types/library";
import type { ProgressUnit, StoredMediaType } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";

type ActivityEvent = Pick<TrackingEvent, "kind" | "change">;
type ActivityItem = { media_type: StoredMediaType; progress_unit?: ProgressUnit };

export function activityEventText(t: Translate, event: ActivityEvent, item: ActivityItem) {
  const from = event.change?.before;
  const to = event.change?.after;
  if (event.kind === "created") return t("tracking.event.created");
  if (event.kind === "score_changed") {
    if (to === null || to === "") return t("tracking.event.scoreRemoved");
    if (from === null || from === "") return t("tracking.event.scoreAdded", { to: String(to) });
    return t("tracking.event.scoreChanged", { from: String(from), to: String(to) });
  }
  if (event.kind === "progress_changed") {
    const unit = getProgressUnit(t, item);
    if (item.media_type === "tv" || item.media_type === "anime") return t("tracking.event.episodes", { to: String(to) });
    if (item.media_type === "manga") return t("tracking.event.chapters", { unit: unit, to: String(to) });
    if (item.media_type === "book") return t("tracking.event.pages", { to: String(to) });
    if (item.media_type === "game") return t("tracking.event.playTime", { to: String(to) });
    return t("tracking.event.progress", { progress: `${to}${unit}` });
  }
  if (event.kind === "status_changed") return t("tracking.event.status", { status: getStatusLabel(t, String(to)) });
  if (event.kind === "total_changed") return to === null ? t("tracking.event.totalRemoved") : t("tracking.event.totalChanged", { to: String(to) });
  if (event.kind === "started_on_changed") return to ? t("tracking.event.startedOn", { to: String(to) }) : t("tracking.event.startedOnRemoved");
  if (event.kind === "finished_on_changed") return to ? t("tracking.event.finishedOn", { to: String(to) }) : t("tracking.event.finishedOnRemoved");
  if (event.kind === "notes_changed") return to ? t("tracking.event.notes") : t("tracking.event.notesRemoved");
  if (event.kind === "repeats_changed") return t("tracking.event.repeats", { to: String(to) });
  if (event.kind.endsWith("_unknown_changed")) return t("tracking.event.dateUnknown");
  return t("tracking.event.changed");
}

export function formatActivityTime(value: string, preferences: UserPreferences) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = formatDate(value, preferences);
  const timePart = new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date);
  return `${datePart} ${timePart}`;
}
