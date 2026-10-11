import type { StatsActivity, StatsReplay, StatsSummary, Timeline } from "../types/activity";
import { apiFetch } from "./client";

export function getStatsActivity(): Promise<StatsActivity> { return apiFetch("/api/media/stats/activity"); }
export function getStatsSummary(): Promise<StatsSummary> { return apiFetch("/api/media/stats/summary"); }
export function getStatsReplay(year: number): Promise<StatsReplay> { return apiFetch(`/api/media/stats/replay?year=${year}`); }
export function getTimeline(signal?: AbortSignal): Promise<Timeline> { return apiFetch("/api/media/timeline", { signal }); }
