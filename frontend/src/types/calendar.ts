import type { MediaType } from "./media";

export type ReleaseCalendarEvent = {
  id: number; entry_id: number; media_id: number; slug: string; title: string; media_type: MediaType;
  status: string; poster_url: string; source: string; kind: "episode" | "release"; season_number: number | null;
  episode_number: number | null; label: string; precision: "datetime" | "date"; scheduled_on: string; scheduled_at: string | null; airs_at: string | null;
};
export type ReleaseCalendar = { events: ReleaseCalendarEvent[]; stale: boolean; refreshed_at: string | null; eligible_media_count: number };
export type ReleaseCalendarRefresh = { media_count: number; event_count: number; removed_event_count: number; refreshed_at: string };
