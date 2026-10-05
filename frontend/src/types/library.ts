import type { NextRelease } from "./releaseSchedules";
import type { Catalog, ProgressUnit, PublicationDate, RelatedMedia, ReleaseCode, Runtime, SearchResult, TitleFields } from "./media";
import type { components } from "./catalog.generated";

export type LibraryClassification = components["schemas"]["LibraryClassificationOut"];
export type TrackingScope = components["schemas"]["LibraryItemOut"]["tracking_scope"];

export type LibraryItem = {
  id: number; media_id: number; slug: string; title: string; media_type: string;
  status: string; progress: number; total: number | null; score: number | null; playthrough: number;
  classification: LibraryClassification; tracking_scope: TrackingScope;
  started_on: string | null; finished_on: string | null; started_on_unknown: boolean; finished_on_unknown: boolean;
  notes: string; created_at: string; updated_at: string; release_year: number | null; poster_url: string;
  default_poster_url: string; artwork_point_color: string; external_url: string; provider: string; provider_id: string;
  season_number: number | null; parent_entry_id: number | null; season_title: string; season_poster_url: string;
  has_custom_poster: boolean; has_custom_backdrop: boolean; default_backdrop_url: string;
  next_release: NextRelease | null; synced_season_count?: number; duration_minutes: number | null;
  supports_details: components["schemas"]["LibraryItemOut"]["supports_details"]; release_status: ReleaseCode | null;
  // The user's backdrop, else the provider's; the facts are in catalog.
  backdrop_url: string; backdrop_focus_x?: number; backdrop_focus_y?: number;
  catalog: Catalog; progress_unit: ProgressUnit;
} & TitleFields;
export type LibrarySummary = Pick<LibraryItem,
  "id" | "media_id" | "slug" | "title" | "media_type" | "classification" | "tracking_scope" | "status" | "progress" |
  "total" | "score" | "playthrough" | "started_on" | "finished_on" | "started_on_unknown" |
  "finished_on_unknown" | "created_at" | "updated_at" | "release_year" | "poster_url" | "provider" |
  "provider_id" | "season_number" | "parent_entry_id" | "season_title" | "season_poster_url" |
  "duration_minutes" | "release_status" | "next_release" | "progress_unit">;
export type StructureGroup = { id: string; title: string; number: number | null; item_count: number | null; release_date: string; poster_url: string; description: string; end_date: string; media_status: string; average_score: number | null; runtime: Runtime | null };
export type StructureItem = { id: string; number: number | null; title: string; subtitle: string; description: string; release_date: string; publication_date?: PublicationDate | null; image_url: string; external_url: string; duration_minutes: number | null };
export type EpisodeWatch = { id: number; entry_id: number; playthrough: number; season_number: number; episode_number: number; provider_episode_id: string; watched_at: string | null; watched_at_unknown: boolean; created_at: string };
export type MediaStructure = { kind: "none" | "episodes" | "editions" | "series"; provider: string; selected_group: string; groups: StructureGroup[]; items: StructureItem[]; related: RelatedMedia[] };
export type LibraryStructuresResponse = { results: Array<{ entry_id: number; structure?: MediaStructure | null; error: string }> };
export type TrackingFields = { library_category_override?: LibraryClassification["override"]; status: string; progress: number; total: number | null; score: number | null; started_on: string | null; finished_on: string | null; started_on_unknown: boolean; finished_on_unknown: boolean; notes: string };
// Adding sends the work's identity and the search result as a seed; the server fetches the facts.
export type AddLibrarySeed = Pick<SearchResult, "provider_key" | "provider_id" | "media_type" | "title" | "subtitle" | "year" | "poster_url" | "external_url" | "total">;
export type AddLibraryPayload = AddLibrarySeed & TrackingFields;
export type TrackingPatch = Partial<TrackingFields>;
export type TrackingEvent = {
  id: number; entry_id: number; media_id: number; playthrough: number; kind: string;
  payload: { field?: string; from?: unknown; to?: unknown; source?: string; requested_delta?: number; applied_delta?: number };
  occurred_at: string;
};
