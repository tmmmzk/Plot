import { type TrackingStatus, mediaTypes, statusLabels, statusOrder } from "../../lib/mediaDefinitions";

const statsMediaColors: Record<string, string> = {
  movie: "#55616d",
  tv: "#6d7985",
  anime: "#84909a",
  manga: "#9ca6ae",
  game: "#b1b8be",
  book: "#c7cccf"
};

const statsStatusColors: Record<TrackingStatus, string> = {
  planned: "#b7aa91",
  in_progress: "#778a9c",
  completed: "#7d9182",
  paused: "#a4a4a4",
  dropped: "#a68383"
};

export const mediaSeries = mediaTypes.map((type) => ({ key: type.value, label: type.label, color: statsMediaColors[type.value] }));
export const statusSeries = statusOrder.map((status) => ({ key: status, label: statusLabels[status], color: statsStatusColors[status] }));

export function countRows<T extends { count: number }>(rows: T[], matches: (row: T) => boolean) {
  return rows.reduce((sum, row) => matches(row) ? sum + row.count : sum, 0);
}

/** Each media type's share of the rows, leaving out the ones with none. */
export function mediaRatio(rows: { category: string; count: number }[]) {
  return mediaTypes
    .map((type) => ({ key: type.value, name: type.label, value: countRows(rows, (row) => row.category === type.value) }))
    .filter((entry) => entry.value > 0);
}

/** One bar per whole point from 0 to 10, stacked by media type. */
export function scoreDistribution(scores: { category: string; count: number; score_point: number }[]) {
  return Array.from({ length: 11 }, (_, score) => ({
    score: String(score),
    ...Object.fromEntries(mediaTypes.map((type) => [
      type.value, countRows(scores, (row) => row.category === type.value && row.score_point === score)
    ]))
  }));
}
