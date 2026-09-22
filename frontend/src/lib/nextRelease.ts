import { formatDate } from "./format";
import type { NextRelease } from "../types/library";
import type { UserPreferences } from "../types/preferences";

export function formatNextRelease(nextRelease: NextRelease, preferences: UserPreferences) {
  const date = nextRelease.scheduled_at
    ? new Date(nextRelease.scheduled_at)
    : new Date(`${nextRelease.scheduled_on}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;

  const now = new Date();
  const eventDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const daysUntil = Math.max(0, Math.round((eventDay - today) / 86_400_000));
  const dayText = daysUntil === 0 ? "오늘" : `${daysUntil}일 후`;
  const timeText = nextRelease.precision === "date" || !nextRelease.scheduled_at ? "" : ` ${new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date)}`;

  return {
    relative: `${dayText}${timeText}`,
    exact: `${formatDate(nextRelease.scheduled_at ?? nextRelease.scheduled_on, preferences)}${timeText}`
  };
}
