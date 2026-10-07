import type { components } from "./catalog.generated";

export type ReleaseEvent = components["schemas"]["ReleaseEventOut"];
export type ReleaseEventFeed = { events: ReleaseEvent[]; stale: boolean; refreshed_at: string | null; eligible_media_count: number };
export type ReleaseScheduleRefresh = { media_count: number; event_count: number; removed_event_count: number; refreshed_at: string };

export type NextRelease = components["schemas"]["NextReleaseOut"];
