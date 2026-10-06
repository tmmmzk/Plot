import type { components } from "./catalog.generated";

export type ReleaseEvent = Omit<components["schemas"]["ReleaseEventOut"], "kind" | "precision"> & {
  kind: "episode" | "release"; precision: "datetime" | "date";
};
export type ReleaseEventFeed = { events: ReleaseEvent[]; stale: boolean; refreshed_at: string | null; eligible_media_count: number };
export type ReleaseScheduleRefresh = { media_count: number; event_count: number; removed_event_count: number; refreshed_at: string };

export type NextRelease = { season_number: number | null; episode_number: number; precision: "datetime" | "date"; airs_at: string; release_date?: string | null };
