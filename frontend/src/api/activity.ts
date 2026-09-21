import type { StatsActivity, Timeline } from "../types/activity";
import { apiFetch } from "./client";

export function getStatsActivity(): Promise<StatsActivity> { return apiFetch("/api/media/stats/activity"); }
export function getTimeline(signal?: AbortSignal): Promise<Timeline> { return apiFetch("/api/media/timeline", { signal }); }
