import { calendarDate, formatDate } from "./format";
import type { NextRelease } from "../types/releaseSchedules";
import type { UserPreferences } from "../types/preferences";

/**
 * The day a date-only release is on, as the server gives it, or its air time. A date-only release is
 * stored as a time on the server, which would fall on another day when read in a browser elsewhere.
 */
export function nextReleaseWhen(nextRelease: NextRelease) {
  return nextRelease.precision === "date" && nextRelease.release_date ? nextRelease.release_date : nextRelease.airs_at;
}

export function formatNextRelease(nextRelease: NextRelease, preferences: UserPreferences) {
  const when = nextReleaseWhen(nextRelease);
  const date = calendarDate(when);
  if (Number.isNaN(date.getTime())) return null;

  const now = new Date();
  const eventDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const daysUntil = Math.max(0, Math.round((eventDay - today) / 86_400_000));
  const dayText = daysUntil === 0 ? "오늘" : `${daysUntil}일 후`;
  const timeText = nextRelease.precision === "date" ? "" : ` ${new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date)}`;

  return {
    relative: `${dayText}${timeText}`,
    exact: `${formatDate(when, preferences)}${timeText}`
  };
}
