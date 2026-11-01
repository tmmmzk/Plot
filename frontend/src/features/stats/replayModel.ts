import { type DitherColor, plotColors } from "../../components/dither/DitherBackdrop";
import { withParticle } from "../../lib/korean";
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
export const animeSeasons = [
  { key: "WINTER", name: "겨울", className: "isWinter" },
  { key: "SPRING", name: "봄", className: "isSpring" },
  { key: "SUMMER", name: "여름", className: "isSummer" },
  { key: "FALL", name: "가을", className: "isFall" }
] as const;

// What progress in a unit reads as: the number card's label and the word after a number. Comics and board games are on
// their way out and are not shown.
export const progressWords: Partial<Record<ProgressUnit, { label: string; unit: string }>> = {
  item: { label: "본 영화", unit: "편" },
  episode: { label: "본 에피소드", unit: "화" },
  chapter: { label: "읽은 챕터", unit: "화" },
  page: { label: "읽은 페이지", unit: "쪽" },
  hour: { label: "플레이 시간", unit: "시간" }
};

/** A record's progress as a detail, "12화"; none for a film, which is one. */
function progressDetail(amount: number, unit: ProgressUnit) {
  const word = unit === "item" ? undefined : progressWords[unit]?.unit;
  return word && `${amount}${word}`;
}

/** One of the year's records: a big number, or a change from one to another, what it means, and the works it is about. */
export type ReplayRecord = { key: string; value: string | [string, string]; unit: string; sentence: string; mediaIds: number[]; detail?: string };

/** The records the year has something for, in the order the page tells them. */
export function replayRecords(replay: StatsReplay, locale: UserPreferences["locale"]): ReplayRecord[] {
  const { highlights } = replay;
  const records: ReplayRecord[] = [];
  if (highlights.quickest) {
    const { amount, days, media_id: mediaId, unit } = highlights.quickest;
    records.push({ key: "quickest", value: String(days), unit: "일", sentence: "가장 빨리 끝낸 작품", mediaIds: [mediaId], detail: progressDetail(amount, unit) });
  }
  if (highlights.longest) {
    records.push({ key: "longest", value: String(highlights.longest.days), unit: "일", sentence: "가장 오래 붙잡은 작품", mediaIds: [highlights.longest.media_id] });
  }
  if (highlights.longest_wait) {
    records.push({ key: "wait", value: String(highlights.longest_wait.days), unit: "일", sentence: "보기까지 가장 오래 걸린 작품", mediaIds: [highlights.longest_wait.media_id] });
  }
  if (highlights.change_of_heart) {
    const { after, before, media_id: mediaId } = highlights.change_of_heart;
    records.push({ key: "heart", value: [before.toFixed(1), after.toFixed(1)], unit: "점", sentence: after > before ? "다시 보니 더 좋아진 작품" : "다시 생각해 본 작품", mediaIds: [mediaId] });
  }
  if (highlights.longest_game) {
    records.push({ key: "game", value: String(Number(highlights.longest_game.hours.toFixed(1))), unit: "시간", sentence: "가장 오래 한 게임", mediaIds: [highlights.longest_game.media_id] });
  }
  if (highlights.rewatched.length) {
    records.push({ key: "rewatched", value: String(highlights.rewatched.length), unit: "편", sentence: "다시 본 작품", mediaIds: highlights.rewatched.map((work) => work.media_id) });
  }
  if (highlights.dropped.length) {
    records.push({ key: "dropped", value: String(highlights.dropped.length), unit: "편", sentence: "보다가 그만둔 작품", mediaIds: highlights.dropped });
  }
  // Added later than the rest, so they give way to them when the page has no room.
  if (highlights.most_time) {
    const { amount, media_id: mediaId, minutes, unit } = highlights.most_time;
    const time = replayDuration(minutes, locale);
    records.push({ key: "mostTime", value: time.text, unit: time.unit, sentence: "올해 가장 오래 본 작품", mediaIds: [mediaId], detail: progressDetail(amount, unit) });
  }
  if (highlights.reunion) {
    const { first_year: firstYear, media_id: mediaId } = highlights.reunion;
    records.push({ key: "reunion", value: String(replay.year - firstYear), unit: "년 만", sentence: "가장 오랜만에 다시 본 작품", mediaIds: [mediaId], detail: `${firstYear}년에 처음` });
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
export function replayDuration(minutes: number, locale: UserPreferences["locale"]) {
  const [value, unit] = minutes >= 60 ? [Math.round(minutes / 60), "시간"] : [Math.round(minutes), "분"];
  return { value, text: value.toLocaleString(locale), unit };
}

/** The year in one sentence: the works finished and, when there is any, the time spent; else the days recorded. The year
itself is in the title above it. */
export function replaySentence(replay: StatsReplay, thisYear: boolean, locale: UserPreferences["locale"]) {
  if (replay.completed_count) {
    // Books and games are not counted as time, so a year of them alone has works finished and no time.
    const time = replayDuration(replay.recorded_minutes, locale);
    return time.value
      ? `${replay.completed_count}편을 끝내고, ${time.text}${time.unit}을 보냈어요`
      : `${replay.completed_count}편을 끝냈어요`;
  }
  if (replay.activity.active_days) return `${replay.activity.active_days}일 동안 기록했어요`;
  // This year may still have some to come.
  return thisYear ? "아직 남긴 기록이 없어요" : "남긴 기록이 없어요";
}

/** An hour of the day as it is said: 새벽 3시, 오전 9시, 낮 12시, 오후 3시, 밤 9시. */
export function hourName(hour: number) {
  if (hour === 0) return "밤 12시";
  if (hour < 6) return `새벽 ${hour}시`;
  if (hour < 12) return `오전 ${hour}시`;
  if (hour === 12) return "낮 12시";
  return hour < 18 ? `오후 ${hour - 12}시` : `밤 ${hour - 12}시`;
}

type CategoryTrend = NonNullable<StatsReplay["taste"]["category_trend"]>;

/** The sentence for what the server found the categories say of the year (`category_trend`). */
function categoryLead({ key, kind, previous_key: previousKey }: CategoryTrend, label: (key: MediaCategory) => string) {
  const name = key ? label(key) : "";
  switch (kind) {
    case "first_changed": return `올해는 ${previousKey ? label(previousKey) : ""}보다 ${withParticle(name, "을")} 더 많이 봤어요`;
    case "started": return `작년엔 없던 ${withParticle(name, "을")} 새로 즐겼어요`;
    case "grew": return `작년보다 ${withParticle(name, "을")} 더 자주 찾았어요`;
    case "still_mostly": return `올해도 ${withParticle(name, "이")} 대부분이었어요`;
    case "still_first": return `작년에 이어 올해도 ${withParticle(name, "이")} 1위예요`;
    case "similar": return "작년과 크게 다르지 않았어요";
    case "mostly": return `올해는 ${withParticle(name, "이")} 대부분이었어요`;
    case "first": return `올해는 ${withParticle(name, "을")} 가장 많이 봤어요`;
    case "spread": return "여러 분야를 고루 즐겼어요";
  }
}

/**
 * The categories finished, each with its share of the year's works and of last year's, the sentence for what the server
 * found in them, and the category that sentence is about when it tells a change. Set beside last year, all of them, a
 * category finished only then too, so a year's change is never cut off (there are no more than the media types); alone,
 * five at most.
 */
export function categoryView(taste: Pick<StatsReplay["taste"], "categories" | "category_trend">, label: (key: MediaCategory) => string) {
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
  return { grown: changed ? trend.key : null, lead: categoryLead(trend, label), rows };
}

/** How much a change from last year reads as: "+12" or "-3", none when there was nothing to compare with. */
export function difference(now: number, before: number | undefined) {
  if (before === undefined || before === 0) return null;
  const change = Math.round(now - before);
  return change === 0 ? "작년과 같아요" : `작년보다 ${change > 0 ? "+" : ""}${change.toLocaleString()}`;
}
