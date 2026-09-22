import type { MediaMetadata, RelatedMedia, SearchResult } from "./media";

export type NextRelease = { season_number: number | null; episode_number: number; precision: "datetime" | "date"; scheduled_on: string; scheduled_at: string | null; airs_at: string | null };
export type LibraryItem = {
  id: number; media_id: number; slug: string; title: string; original_title: string; media_type: string;
  status: string; progress: number; total: number | null; score: number | null; repeats: number; playthrough: number;
  started_on: string | null; finished_on: string | null; started_on_unknown: boolean; finished_on_unknown: boolean;
  notes: string; created_at: string; updated_at: string; release_year: number | null; poster_url: string;
  default_poster_url: string; artwork_point_color: string; external_url: string; provider: string; provider_id: string;
  season_number: number | null; parent_entry_id: number | null; season_title: string; season_poster_url: string;
  has_custom_poster: boolean; has_custom_backdrop: boolean; default_backdrop_url: string;
  next_release: NextRelease | null; synced_season_count?: number;
} & MediaMetadata;
export type LibrarySummary = Pick<LibraryItem,
  "id" | "media_id" | "slug" | "title" | "media_type" | "library_category" | "status" | "progress" |
  "total" | "score" | "repeats" | "playthrough" | "started_on" | "finished_on" | "started_on_unknown" |
  "finished_on_unknown" | "created_at" | "updated_at" | "release_year" | "poster_url" | "provider" |
  "provider_id" | "season_number" | "parent_entry_id" | "season_title" | "season_poster_url" |
  "duration_minutes" | "media_status" | "release_date" | "next_release" | "progress_unit">;
export type StructureGroup = { id: string; title: string; number: number | null; item_count: number | null; release_date: string; poster_url: string; description: string; end_date: string; media_status: string; average_score: number | null; duration_minutes: number | null };
export type StructureItem = { id: string; number: number | null; title: string; subtitle: string; description: string; release_date: string; image_url: string; external_url: string; duration_minutes: number | null };
export type EpisodeWatch = { id: number; entry_id: number; playthrough: number; season_number: number; episode_number: number; provider_episode_id: string; watched_at: string | null; watched_at_unknown: boolean; created_at: string };
export type MediaStructure = { kind: "none" | "episodes" | "editions" | "series"; provider: string; selected_group: string; groups: StructureGroup[]; items: StructureItem[]; related: RelatedMedia[] };
export type LibraryStructuresResponse = { results: Array<{ entry_id: number; structure?: MediaStructure | null; error: string }> };
export type TrackingFields = { library_category?: string; status: string; progress: number; total: number | null; score: number | null; repeats: number; started_on: string | null; finished_on: string | null; started_on_unknown: boolean; finished_on_unknown: boolean; notes: string };
export type AddLibraryPayload = Omit<SearchResult, "metadata"> & TrackingFields;
export type TrackingPatch = Partial<TrackingFields>;
export type TrackingEvent = {
  id: number; entry_id: number; media_id: number; playthrough: number; kind: string;
  payload: { field?: string; from?: unknown; to?: unknown; source?: string; requested_delta?: number; applied_delta?: number };
  occurred_at: string;
};
