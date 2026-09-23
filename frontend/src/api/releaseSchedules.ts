import type { ReleaseEventFeed, ReleaseScheduleRefresh } from "../types/releaseSchedules";
import { apiFetch } from "./client";

export function getReleaseEvents(start: string, end: string, signal?: AbortSignal): Promise<ReleaseEventFeed> {
  const params = new URLSearchParams({ start, end, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
  return apiFetch(`/api/media/release-events?${params.toString()}`, { signal });
}

export function refreshReleaseSchedules(): Promise<ReleaseScheduleRefresh> {
  return apiFetch("/api/media/release-schedules/refresh", { method: "POST" }, 60_000);
}
