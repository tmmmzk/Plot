import type { ReleaseCalendar, ReleaseCalendarRefresh } from "../types/calendar";
import { apiFetch } from "./client";

export function getReleaseEvents(start: string, end: string, signal?: AbortSignal): Promise<ReleaseCalendar> {
  const params = new URLSearchParams({ start, end });
  return apiFetch(`/api/media/release-events?${params.toString()}`, { signal });
}

export function refreshReleaseSchedules(): Promise<ReleaseCalendarRefresh> {
  return apiFetch("/api/media/release-schedules/refresh", { method: "POST" }, 60_000);
}
