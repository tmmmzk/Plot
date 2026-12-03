import { currentLanguage, t, type Language } from "../i18n";
import type { UserPreferences } from "../types/preferences";
import type { PartialDate, PublicationQuantity } from "../types/media";

/** A label read aloud. Screen readers name the meta line's middle dot or stop awkwardly at it, so its parts are read as a list. */
export function spokenLabel(text: string) { return text.split(" · ").join(", "); }
export function clampNumber(value: number, min: number, max?: number) { if (Number.isNaN(value)) return min; return Math.min(Math.max(value, min), max ?? value); }
export function formatHourValue(hours: number) { return Number.isInteger(hours) ? hours.toFixed(0) : hours.toFixed(1); }
export function formatHours(hours: number) { return t("common.format.hours", { value: formatHourValue(hours) }); }
export function normalizeCommunityScore(score: number | null, scale?: number) { if (score === null) return null; if (scale && scale > 0) return score * 10 / scale; return score > 10 ? score / 10 : score; }
export function formatAverageScore(score: number | null, scale?: number) { const normalized = normalizeCommunityScore(score, scale); return normalized === null ? "" : `${normalized.toFixed(1)} / 10`; }
export function calendarDate(value: string) {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return dateOnly ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])) : new Date(value);
}
export function formatDate(value: string | null, preferences: UserPreferences) {
  if (!value) return "";
  const date = calendarDate(value); if (Number.isNaN(date.getTime())) return value;
  const year = date.getFullYear(); const month = String(date.getMonth() + 1).padStart(2, "0"); const day = String(date.getDate()).padStart(2, "0");
  // Each format orders the month and day as formatMonthDay does, and puts the year first or last.
  const format = preferences.date_format; const monthDay = formatMonthDay(month, day, format);
  return format.startsWith("yyyy") ? `${year}${format[4]}${monthDay}` : `${monthDay}${format[5]}${year}`;
}
/** A short count in the screen's language: 1.2만 in Korean, 12K in English. */
export function formatCompactCount(count: number) {
  return new Intl.NumberFormat(currentLanguage(), { notation: "compact", maximumFractionDigits: 1 }).format(count);
}
/** A time of day in the user's region, on the 12- or 24-hour clock they chose; null when the value does not parse. */
export function formatTime(value: string | Date, preferences: UserPreferences) {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(preferences.language, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date);
}
/** A moment in the user's date and time formats; null when the value does not parse. */
export function formatDateTime(value: string, preferences: UserPreferences) {
  const time = formatTime(value, preferences);
  return time === null ? null : `${formatDate(value, preferences)} ${time}`;
}
function formatDateRange(startedOn: string | null, finishedOn: string | null, preferences: UserPreferences, startedUnknown = false, finishedUnknown = false) {
  const started = startedUnknown ? t("common.format.unknownStart") : formatDate(startedOn, preferences); const finished = finishedUnknown ? t("common.format.unknownEnd") : formatDate(finishedOn, preferences);
  if (started && finished) return t("common.format.dateRange", { start: started, end: finished }); if (started) return t("common.format.dateFrom", { start: started }); if (finished) return t("common.format.dateUntil", { end: finished }); return t("common.format.noDates");
}
type RecordDates = { started: { date?: string | null; unknown?: boolean } | null; finished: { date?: string | null; unknown?: boolean } | null };
export function formatRecordDates({ started, finished }: RecordDates, preferences: UserPreferences) {
  return formatDateRange(started?.date ?? null, finished?.date ?? null, preferences, started?.unknown ?? false, finished?.unknown ?? false);
}
// A day without its year, in the order the date format puts them.
export function formatMonthDay(month: string, day: string, format: UserPreferences["date_format"]) {
  if (format === "yyyy.mm.dd") return `${month}.${day}`;
  if (format === "dd/mm/yyyy") return `${day}/${month}`;
  if (format === "mm/dd/yyyy") return `${month}/${day}`;
  return `${month}-${day}`;
}
// Every partial date follows the date format; a year or a year and month have no day to order.
export function formatPartialDate(value: PartialDate | null | undefined, preferences: UserPreferences) {
  if (!value) return "";
  if (value.precision === "day") return formatDate(value.value, preferences);
  // A birthday without its year is held as ISO `--MM-DD`.
  if (value.precision === "month_day") return formatMonthDay(value.value.slice(2, 4), value.value.slice(5, 7), preferences.date_format);
  return value.value;
}
export function formatPublicationQuantity(value?: PublicationQuantity | null) {
  if (!value) return "";
  const keys = {
    page: { exact: "common.format.pageQuantity", estimate: "common.format.estimatedPageQuantity" },
    chapter: { exact: "common.format.chapterQuantity", estimate: "common.format.estimatedChapterQuantity" },
    volume: { exact: "common.format.volumeQuantity", estimate: "common.format.estimatedVolumeQuantity" }
  } as const;
  return t(keys[value.unit][value.basis === "estimate" ? "estimate" : "exact"], { value: value.value });
}
const languageNames = new Map<Language, Intl.DisplayNames>();
function currentLanguageNames() {
  if (typeof Intl.DisplayNames !== "function") return undefined;
  const language = currentLanguage();
  let names = languageNames.get(language);
  if (!names) {
    names = new Intl.DisplayNames(language, { type: "language", fallback: "none" });
    languageNames.set(language, names);
  }
  return names;
}
/** Localized name for a stored language code (two letters where one exists, see language_code in the backend). */
export function formatLanguage(language: string) { const code = language.trim().toLowerCase(); if (!/^[a-z]{2,3}$/.test(code)) return language; try { return currentLanguageNames()?.of(code) ?? language; } catch { return language; } }
export function dateTime(value: string | null) { if (!value) return 0; const date = new Date(value); return Number.isNaN(date.getTime()) ? 0 : date.getTime(); }
