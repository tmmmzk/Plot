import { t } from "../i18n";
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

/**
 * When a next release stops being next: a timed one when it airs, a date-only one when its day ends.
 * Responses are cached for hours, so one can name a release that is already out.
 */
function nextReleaseEndsAt(nextRelease: NextRelease) {
  if (nextRelease.precision !== "date") return new Date(nextRelease.airs_at).getTime();
  const day = calendarDate(nextReleaseWhen(nextRelease));
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
}

export function isNextReleaseAhead(nextRelease: NextRelease, now = Date.now()) {
  return nextReleaseEndsAt(nextRelease) > now;
}

/** A response's cache time, cut short so it is fetched again once its next release is out. */
export function untilNextReleaseEnds(ttl: number, nextRelease?: NextRelease | null, now = Date.now()) {
  if (!nextRelease) return ttl;
  const remaining = nextReleaseEndsAt(nextRelease) - now;
  return Number.isNaN(remaining) ? ttl : Math.min(ttl, Math.max(remaining, 0));
}

// "오늘" or "N일 후" for a day yet to come, counted in calendar days.
export function daysUntilText(date: Date, now = new Date()) {
  const eventDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const daysUntil = Math.max(0, Math.round((eventDay - today) / 86_400_000));
  return daysUntil === 0 ? t("common.nextRelease.today") : t("common.nextRelease.daysUntil", { daysUntil });
}

export function formatNextRelease(nextRelease: NextRelease, preferences: UserPreferences) {
  const when = nextReleaseWhen(nextRelease);
  const date = calendarDate(when);
  if (Number.isNaN(date.getTime())) return null;

  const dayText = daysUntilText(date);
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
