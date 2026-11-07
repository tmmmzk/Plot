import type { Translate } from "../../i18n";
import { type DitherColor, plotColors } from "../../components/dither/DitherBackdrop";
import type { StatsReplay } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { MediaCategory, ProgressUnit } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";

/** One library row for each work, the latest playthrough, to draw a work the server names by media ID. */
export function libraryWorks(entriesById: Map<number, LibraryRecord>) {
  const works = new Map<number, LibraryRecord>();
  for (const row of entriesById.values()) {
    const current = works.get(row.item.id);
    if (!current || row.scope.playthrough > current.scope.playthrough) works.set(row.item.id, row);
  }
  return works;
}

/** The year's weighted poster colors, padded with Plot's own at half weight to at least three. */
export function replayPalette(replay: StatsReplay): DitherColor[] {
  const colors = replay.palette.filter(({ color }) => /^#[0-9a-f]{6}$/i.test(color));
  const fill = plotColors.filter(({ color }) => !colors.some((entry) => entry.color === color));
  return colors.length >= 3 ? colors : [...colors, ...fill].slice(0, 3);
}

/** The four broadcast seasons in the year's order: the provider's key, its name and the class that colors it. */
export const animeSeasons = (t: Translate) => [
  { key: "WINTER", name: t("media.seasons.winter"), className: "isWinter" },
  { key: "SPRING", name: t("media.seasons.spring"), className: "isSpring" },
  { key: "SUMMER", name: t("media.seasons.summer"), className: "isSummer" },
  { key: "FALL", name: t("media.seasons.fall"), className: "isFall" }
] as const;

// What progress in a unit reads as: the number card's label and the word after a number. Comics and board games are on
// their way out and are not shown.
export const progressWords = (t: Translate): Partial<Record<ProgressUnit, { label: string; unit: string }>> => ({
  item: { label: t("stats.progress.movie"), unit: t("stats.units.work") },
  episode: { label: t("stats.progress.episode"), unit: t("lists.rules.episodeUnit") },
  chapter: { label: t("stats.progress.chapter"), unit: t("lists.rules.episodeUnit") },
  page: { label: t("stats.progress.page"), unit: t("lists.rules.pageUnit") },
  hour: { label: t("stats.progress.hour"), unit: t("media.progressUnits.hour") }
});

/** A record's progress as a detail, "12화"; none for a film, which is one. */
function progressDetail(t: Translate, amount: number, unit: ProgressUnit) {
  const word = unit === "item" ? undefined : progressWords(t)[unit]?.unit;
  return word && `${amount}${word}`;
}

/** One of the year's records: a big number, or a change from one to another, what it means, and the works it is about. */
export type ReplayRecord = { key: string; value: string | [string, string]; unit: string; sentence: string; mediaIds: number[]; detail?: string };

/** The records the year has something for, in the order the page tells them. */
export function replayRecords(t: Translate, replay: StatsReplay, locale: UserPreferences["locale"]): ReplayRecord[] {
  const { highlights } = replay;
  const records: ReplayRecord[] = [];
  if (highlights.quickest) {
    const { amount, days, media_id: mediaId, unit } = highlights.quickest;
    records.push({ key: "quickest", value: String(days), unit: t("lists.rules.dayUnit"), sentence: t("stats.records.quickest"), mediaIds: [mediaId], detail: progressDetail(t, amount, unit) });
  }
  if (highlights.longest) {
    records.push({ key: "longest", value: String(highlights.longest.days), unit: t("lists.rules.dayUnit"), sentence: t("stats.records.longest"), mediaIds: [highlights.longest.media_id] });
  }
  if (highlights.longest_wait) {
    records.push({ key: "wait", value: String(highlights.longest_wait.days), unit: t("lists.rules.dayUnit"), sentence: t("stats.records.wait"), mediaIds: [highlights.longest_wait.media_id] });
  }
  if (highlights.change_of_heart) {
    const { after, before, media_id: mediaId } = highlights.change_of_heart;
    records.push({ key: "heart", value: [before.toFixed(1), after.toFixed(1)], unit: t("lists.rules.scoreUnit"), sentence: after > before ? t("stats.records.improved") : t("stats.records.reconsidered"), mediaIds: [mediaId] });
  }
  if (highlights.longest_game) {
    records.push({ key: "game", value: String(Number(highlights.longest_game.hours.toFixed(1))), unit: t("media.progressUnits.hour"), sentence: t("stats.records.game"), mediaIds: [highlights.longest_game.media_id] });
  }
  if (highlights.rewatched.length) {
    records.push({ key: "rewatched", value: String(highlights.rewatched.length), unit: t("stats.units.work"), sentence: t("stats.records.rewatched"), mediaIds: highlights.rewatched.map((work) => work.media_id) });
  }
  if (highlights.dropped.length) {
    records.push({ key: "dropped", value: String(highlights.dropped.length), unit: t("stats.units.work"), sentence: t("stats.records.dropped"), mediaIds: highlights.dropped });
  }
  // Added later than the rest, so they give way to them when the page has no room.
  if (highlights.most_time) {
    const { amount, media_id: mediaId, minutes, unit } = highlights.most_time;
    const time = replayDuration(t, minutes, locale);
    records.push({ key: "mostTime", value: time.text, unit: time.unit, sentence: t("stats.records.mostTime"), mediaIds: [mediaId], detail: progressDetail(t, amount, unit) });
  }
  if (highlights.reunion) {
    const { first_year: firstYear, media_id: mediaId } = highlights.reunion;
    records.push({ key: "reunion", value: String(replay.year - firstYear), unit: t("stats.units.yearsApart"), sentence: t("stats.records.reunion"), mediaIds: [mediaId], detail: t("stats.records.firstYear", { firstYear }) });
  }
  return records;
}

/** Release years in up to `slots` columns from the oldest to the year, each holding the works released in it. */
export function releaseColumns(replay: StatsReplay, slots = 24) {
  const rows = replay.eras.release_years;
  if (!rows.length) return [];
  const first = rows[0].year;
  const span = replay.year - first + 1;
  const width = Math.max(1, Math.ceil(span / slots));
  const columns = Array.from({ length: Math.ceil(span / width) }, (_, index) => ({ from: first + index * width, count: 0 }));
  for (const row of rows) columns[Math.floor((row.year - first) / width)].count += row.count;
  return columns.map((column) => ({ ...column, to: Math.min(column.from + width - 1, replay.year) }));
}

/** Minutes as whole hours from an hour up, else as whole minutes. */
export function replayDuration(t: Translate, minutes: number, locale: UserPreferences["locale"]) {
  const [value, unit] = minutes >= 60 ? [Math.round(minutes / 60), t("media.progressUnits.hour")] : [Math.round(minutes), t("lists.rules.minuteUnit")];
  return { value, text: value.toLocaleString(locale), unit };
}

/** The year in one sentence: the works finished and, when there is any, the time spent; else the days recorded. The year
itself is in the title above it. */
export function replaySentence(t: Translate, replay: StatsReplay, thisYear: boolean, locale: UserPreferences["locale"]) {
  if (replay.completed_count) {
    // Books and games are not counted as time, so a year of them alone has works finished and no time.
    const time = replayDuration(t, replay.recorded_minutes, locale);
    return time.value
      ? t("stats.hero.completedWithTime", { text: time.text, unit: time.unit, count: replay.completed_count })
      : t("stats.hero.completedSentence", { count: replay.completed_count });
  }
  if (replay.activity.active_days) return t("stats.hero.activeSentence", { days: replay.activity.active_days });
  // This year may still have some to come.
  return thisYear ? t("stats.hero.emptyThisYear") : t("stats.hero.empty");
}

/** An hour of the day as it is said: 새벽 3시, 오전 9시, 낮 12시, 오후 3시, 밤 9시. */
export function hourName(t: Translate, hour: number) {
  if (hour === 0) return t("stats.hour.midnight");
  if (hour < 6) return t("stats.hour.dawn", { hour });
  if (hour < 12) return t("stats.hour.morning", { hour });
  if (hour === 12) return t("stats.hour.noon");
  return hour < 18 ? t("stats.hour.afternoon", { hour: hour - 12 }) : t("stats.hour.night", { hour: hour - 12 });
}

type CategoryTrend = NonNullable<StatsReplay["taste"]["category_trend"]>;

/** The sentence for what the server found the categories say of the year (`category_trend`). */
function categoryLead(t: Translate, { key, kind, previous_key: previousKey }: CategoryTrend, label: (key: MediaCategory) => string) {
  const name = key ? label(key) : "";
  switch (kind) {
    case "first_changed": return t("stats.category.firstChanged", { name, previous: previousKey ? label(previousKey) : "" });
    case "started": return t("stats.category.started", { name });
    case "grew": return t("stats.category.grew", { name });
    case "still_mostly": return t("stats.category.stillMostly", { name });
    case "still_first": return t("stats.category.stillFirst", { name });
    case "similar": return t("stats.category.similar");
    case "mostly": return t("stats.category.mostly", { name });
    case "first": return t("stats.category.first", { name });
    case "spread": return t("stats.category.spread");
  }
}

/**
 * The categories finished, each with its share of the year's works and of last year's, the sentence for what the server
 * found in them, and the category that sentence is about when it tells a change. Set beside last year, all of them, a
 * category finished only then too, so a year's change is never cut off (there are no more than the media types); alone,
 * five at most.
 */
export function categoryView(t: Translate, taste: Pick<StatsReplay["taste"], "categories" | "category_trend">, label: (key: MediaCategory) => string) {
  const trend = taste.category_trend;
  if (!trend) return null;
  const now = taste.categories.reduce((sum, row) => sum + row.count, 0);
  const before = taste.categories.reduce((sum, row) => sum + (row.previous_count ?? 0), 0);
  const compared = taste.categories.some((row) => row.previous_count !== null);
  const rows = taste.categories
    .filter((row) => row.count > 0 || (row.previous_count ?? 0) > 0)
    .slice(0, compared ? undefined : 5)
    .map((row) => ({
      key: row.key,
      label: label(row.key),
      count: row.count,
      share: row.count / now,
      previous: row.previous_count,
      previousShare: row.previous_count === null ? null : row.previous_count / before
    }));
  const changed = trend.kind === "first_changed" || trend.kind === "started" || trend.kind === "grew";
  return { grown: changed ? trend.key : null, lead: categoryLead(t, trend, label), rows };
}

/** How much a change from last year reads as: "+12" or "-3", none when there was nothing to compare with. */
export function difference(t: Translate, now: number, before: number | undefined, locale: UserPreferences["locale"]) {
  if (before === undefined || before === 0) return null;
  const change = Math.round(now - before);
  return change === 0 ? t("stats.difference.same") : t("stats.difference.changed", { sign: change > 0 ? "+" : "", change: change.toLocaleString(locale) });
}
