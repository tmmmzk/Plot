import type { MediaType } from "./media";

export type ReleaseEvent = {
  id: number; entry_id: number; media_id: number; slug: string; title: string; media_type: MediaType;
  status: string; poster_url: string; source: string; kind: "episode" | "release"; season_number: number | null;
  episode_number: number | null; label: string; precision: "datetime" | "date"; airs_at: string; release_date?: string | null;
};
export type ReleaseEventFeed = { events: ReleaseEvent[]; stale: boolean; refreshed_at: string | null; eligible_media_count: number };
export type ReleaseScheduleRefresh = { media_count: number; event_count: number; removed_event_count: number; refreshed_at: string };

export type NextRelease = { season_number: number | null; episode_number: number; precision: "datetime" | "date"; airs_at: string; release_date?: string | null };
