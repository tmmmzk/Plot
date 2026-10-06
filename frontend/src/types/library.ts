import type { NextRelease } from "./releaseSchedules";
import type { Catalog, ItemSummary, ProgressUnit, RelatedMedia, ReleaseCode } from "./media";
import type { components } from "./catalog.generated";

type Schemas = components["schemas"];

export type LibraryClassification = Schemas["LibraryClassificationOut"];
export type TrackingScope = Schemas["LibrarySummaryOut"]["tracking_scope"];

// A work in the user's library: its facts and what the user set for it, but no records.
export type MediaItem = Omit<Schemas["MediaItemOut"], "catalog" | "progress_unit" | "next_release"> & {
  catalog: Catalog; progress_unit: ProgressUnit; next_release: NextRelease | null;
};
export type RecordDate = Schemas["RecordDateOut"];
export type RecordScope = Schemas["TrackingScopeOut"];
export type TrackingRecord = Omit<Schemas["TrackingRecordOut"], "progress"> & {
  progress: { value: number; total: number | null; unit: ProgressUnit };
};
// One row of the library list: a record with the summary of its work.
export type LibrarySummary = {
  id: number; media_id: number; slug: string; title: string; media_type: string;
  classification: LibraryClassification; tracking_scope: TrackingScope;
  status: string; progress: number; total: number | null; score: number | null; playthrough: number;
  started_on: string | null; finished_on: string | null; started_on_unknown: boolean; finished_on_unknown: boolean;
  created_at: string; updated_at: string; release_year: number | null; poster_url: string; provider: string; provider_id: string;
  season_number: number | null; parent_entry_id: number | null; season_title: string; season_poster_url: string;
  duration_minutes: number | null; release_status: ReleaseCode | null; next_release?: NextRelease | null; progress_unit: ProgressUnit;
};
// After a record changes, every record of that work and their library rows; the caller swaps both in.
export type TrackingChange = Omit<Schemas["TrackingChangeOut"], "trackings" | "library"> & {
  trackings: TrackingRecord[]; library: LibrarySummary[];
};
export type ItemChange = { item: MediaItem; library: LibrarySummary[] };
// A watch changes its season record, so it comes with the work's records and rows; null after a delete.
export type EpisodeWatchChange = TrackingChange & { watch: EpisodeWatch | null };
export type AddLibraryResult = TrackingChange & { item: MediaItem };
export type StructureGroup = Schemas["StructureGroupOut"];
export type StructureItem = Schemas["StructureItemOut"];
export type EpisodeWatch = { id: number; entry_id: number; playthrough: number; season_number: number; episode_number: number; provider_episode_id: string; watched_at: string | null; watched_at_unknown: boolean; created_at: string };
export type MediaStructure = { kind: "none" | "episodes" | "editions" | "series"; provider: string; selected_group: string; groups: StructureGroup[]; items: StructureItem[]; related: RelatedMedia[] };
export type ItemStructuresResponse = { results: Array<{ media_id: number; structure?: MediaStructure | null; error: string }> };
// Omitted fields keep their saved value; inside dates, null clears one.
export type RecordDateInput = { date: string } | { unknown: true } | null;
export type TrackingInput = {
  status?: string; progress?: { value?: number; total?: number | null }; score?: number | null;
  dates?: { started?: RecordDateInput; finished?: RecordDateInput }; notes?: string;
};
// Adding sends the work's summary from the search result as a seed; the server fetches the facts.
export type AddLibrarySeed = Pick<ItemSummary, "source" | "media_type" | "title" | "release_year" | "images">;
export type AddLibraryPayload = { item: AddLibrarySeed } & TrackingInput & { library_category_override?: LibraryClassification["override"] };
export type TrackingEvent = {
  id: number; entry_id: number; media_id: number; playthrough: number; kind: string;
  payload: { field?: string; from?: unknown; to?: unknown; source?: string; requested_delta?: number; applied_delta?: number };
  occurred_at: string;
};
