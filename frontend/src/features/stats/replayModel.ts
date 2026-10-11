import type { DitherColor } from "../../components/dither/DitherBackdrop";
import type { StatsReplay } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";

// Plot's own colors, for a year with too few posters to make bands of their own.
const fallbackColors = ["#0e5381", "#7d9182", "#b7aa91", "#778a9c"];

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
  const fill = fallbackColors.filter((color) => !colors.some((entry) => entry.color === color)).map((color) => ({ color, weight: 0.5 }));
  return colors.length >= 3 ? colors : [...colors, ...fill].slice(0, 3);
}

/** The four broadcast seasons in the year's order: the provider's key, its name and the class that colors it. */
export const animeSeasons = [
  { key: "WINTER", name: "겨울", className: "isWinter" },
  { key: "SPRING", name: "봄", className: "isSpring" },
  { key: "SUMMER", name: "여름", className: "isSummer" },
  { key: "FALL", name: "가을", className: "isFall" }
] as const;

const unitWords: Record<string, string> = { episode: "화", chapter: "화", page: "쪽", hour: "시간" };

/** One of the year's records: a big number, or a change from one to another, what it means, and the works it is about. */
export type ReplayRecord = { key: string; value: string | [string, string]; unit: string; sentence: string; mediaIds: number[]; detail?: string };

/** The records the year has something for, in the order the page tells them. */
export function replayRecords(replay: StatsReplay): ReplayRecord[] {
  const { highlights } = replay;
  const records: ReplayRecord[] = [];
  if (highlights.quickest) {
    const { amount, days, media_id: mediaId, unit } = highlights.quickest;
    records.push({ key: "quickest", value: String(days), unit: "일", sentence: "가장 빨리 끝낸 작품", mediaIds: [mediaId], detail: unitWords[unit] && `${amount}${unitWords[unit]}` });
  }
  if (highlights.longest) {
    records.push({ key: "longest", value: String(highlights.longest.days), unit: "일", sentence: "가장 오래 붙잡은 작품", mediaIds: [highlights.longest.media_id] });
  }
  if (highlights.longest_wait) {
    records.push({ key: "wait", value: String(highlights.longest_wait.days), unit: "일", sentence: "찜해 두고 가장 오래 묵힌 작품", mediaIds: [highlights.longest_wait.media_id] });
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

/** How much a change from last year reads as: "+12" or "-3", none when there was nothing to compare with. */
export function difference(now: number, before: number | undefined) {
  if (before === undefined || before === 0) return null;
  const change = Math.round(now - before);
  return change === 0 ? "작년과 같아요" : `작년보다 ${change > 0 ? "+" : ""}${change.toLocaleString()}`;
}
