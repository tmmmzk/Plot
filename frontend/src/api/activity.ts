import type { StatsActivity, StatsRanking, StatsReplay, StatsSummary, Timeline } from "../types/activity";
import type { MediaCategory } from "../types/media";
import { apiFetch } from "./client";

export function getStatsActivity(): Promise<StatsActivity> { return apiFetch("/api/media/stats/activity"); }
export function getStatsSummary(): Promise<StatsSummary> { return apiFetch("/api/media/stats/summary"); }
/** A page of the score ranking, of one category or of all. */
export function getStatsRanking(category: MediaCategory | null, offset: number, limit: number, signal?: AbortSignal): Promise<StatsRanking> {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  if (category) params.set("category", category);
  return apiFetch(`/api/media/stats/ranking?${params}`, { signal });
}
export function getStatsReplay(year: number): Promise<StatsReplay> { return apiFetch(`/api/media/stats/replay?year=${year}`); }
/** A page of the timeline, newest first; the first without a cursor, the next with the page's `next_cursor`. */
export function getTimeline(cursor: string, signal?: AbortSignal): Promise<Timeline> {
  return apiFetch(`/api/media/timeline${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`, { signal });
}
