import type { LibraryClassification, LibraryItem, TrackingEvent } from "./library";
import type { MediaType } from "./media";

export type StatsActivity = { start_date: string; end_date: string; total_count: number; active_days: number; max_count: number; days: Array<{ date: string; count: number }> };
export type TimelineRecord = {
  id: string; activity_key: string; kind: string; entry_id: number; media_id: number; title: string;
  media_type: MediaType; classification: LibraryClassification; poster_url: string; playthrough: number;
  season_number: number | null; episode_number: number | null; episode_title: string;
  progress_unit: LibraryItem["progress_unit"]; payload: TrackingEvent["payload"];
  occurred_on: string; occurred_at: string | null;
};
export type Timeline = { records: TimelineRecord[] };
