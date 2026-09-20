import type { ReleaseCalendar, ReleaseCalendarRefresh } from "../types/calendar";
import { apiFetch } from "./client";

export function getReleaseCalendar(start: string, end: string, signal?: AbortSignal): Promise<ReleaseCalendar> {
  const params = new URLSearchParams({ start, end });
  return apiFetch(`/api/media/calendar?${params.toString()}`, { signal });
}
export function refreshReleaseCalendar(): Promise<ReleaseCalendarRefresh> {
  return apiFetch("/api/media/calendar/refresh", { method: "POST" }, 60_000);
}
