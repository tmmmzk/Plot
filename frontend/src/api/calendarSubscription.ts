import { t } from "../i18n";
import { endSession } from "../lib/authSession";
import { apiFetch } from "./client";

export type CalendarSubscription = {
  url: string | null;
};

const path = "/api/media/calendar/subscription";

export function getCalendarSubscription(): Promise<CalendarSubscription> {
  return apiFetch(path);
}

export function createCalendarSubscription(): Promise<CalendarSubscription> {
  return apiFetch(path, { method: "POST" });
}

export function rotateCalendarSubscription(): Promise<CalendarSubscription> {
  return apiFetch(`${path}/rotate`, { method: "POST" });
}

export function deleteCalendarSubscription(): Promise<void> {
  return apiFetch(path, { method: "DELETE" });
}

export async function downloadCalendarMonth(start: string, end: string): Promise<void> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const response = await fetch(`/api/media/calendar/export.ics?${new URLSearchParams({ start, end, tz })}`, {
    credentials: "include"
  });
  // Read past apiFetch for the file, so a session that ended is noticed here as there.
  if (response.status === 401) endSession();
  if (!response.ok) {
    let detail = t("common.calendarSubscription.downloadFailed");
    try {
      const body = await response.json() as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch { /* Keep the fallback error. */ }
    throw new Error(detail);
  }
  const objectUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = `plot-${start.slice(0, 7)}.ics`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
