import type { NextRelease } from "./releaseSchedules";
import type { Catalog, ItemSummary, ProgressUnit, RelatedMedia } from "./media";
import type { components } from "./catalog.generated";

type Schemas = components["schemas"];

export type LibraryClassification = Schemas["LibraryClassificationOut"];

// A work in the user's library: its facts and what the user set for it, but no records.
export type MediaItem = Omit<Schemas["MediaItemOut"], "catalog" | "progress_unit" | "next_release"> & {
  catalog: Catalog; progress_unit: ProgressUnit; next_release: NextRelease | null;
};
export type RecordDate = Schemas["RecordDateOut"];
export type RecordScope = Schemas["TrackingScopeOut"];
// One record as every response gives it; the records request adds its notes, a library row its work.
export type TrackingRecord = Omit<Schemas["TrackingRecordOut"], "progress"> & {
  progress: { value: number; total: number | null; unit: ProgressUnit };
};
// The work a library row belongs to, with what the library screens sort and filter by.
export type LibraryItem = Omit<Schemas["LibraryItemOut"], "next_release"> & { next_release: NextRelease | null };
// One row of the library list: a record without its notes, and its work.
export type LibraryRecord = Omit<TrackingRecord, "notes"> & { item: LibraryItem };
// After a record changes, every record of that work and their library rows; the caller swaps both in.
export type TrackingChange = Omit<Schemas["TrackingChangeOut"], "trackings" | "library"> & {
  trackings: TrackingRecord[]; library: LibraryRecord[];
};
export type ItemChange = { item: MediaItem; library: LibraryRecord[] };
// A watch changes its season record, so it comes with the work's records and rows and the season's watches.
export type EpisodeWatchChange = TrackingChange & Pick<Schemas["EpisodeWatchChangeOut"], "season_number" | "watches">;
export type AddLibraryResult = TrackingChange & { item: MediaItem };
export type StructureGroup = Schemas["StructureGroupOut"];
export type StructureItem = Schemas["StructureItemOut"];
export type EpisodeWatch = Schemas["EpisodeWatchOut"];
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
