import type { Catalog, ItemSummary, RelatedMedia } from "./media";
import type { components } from "./catalog.generated";

type Schemas = components["schemas"];

export type LibraryClassification = Schemas["LibraryClassificationOut"];

// A work in the user's library: its facts and what the user set for it, but no records.
export type MediaItem = Omit<Schemas["MediaItemOut"], "catalog"> & { catalog: Catalog };
export type RecordScope = Schemas["TrackingScopeOut"];
// One record as every response gives it; the records request adds its notes, a library row its work.
export type TrackingRecord = Schemas["TrackingRecordOut"];
// The work a library row belongs to, with what the library screens sort and filter by.
export type LibraryItem = Schemas["LibraryItemOut"];
// One row of the library list: a record without its notes, and its work.
export type LibraryRecord = Schemas["LibraryRecordOut"];
// A page of a library view, and where in the view the next one starts.
export type LibraryPage = Schemas["LibraryPageOut"];
// A collage shelf group's works for a board's empty cells, and how many could go in all.
export type ShelfFill = Schemas["ShelfFillOut"];
// A category's cards (each work's and season's latest playthrough) and all its records.
export type LibraryCount = Schemas["LibraryCountOut"];
// A built-in home section's first cards, as many as it shows.
export type HomeSection = Schemas["HomeSectionOut"];
// After a record changes, every record of that work and their library rows; the caller swaps both in.
export type TrackingChange = Schemas["TrackingChangeOut"];
export type ItemChange = { item: MediaItem; library: LibraryRecord[] };
// A watch changes its season record, so it comes with the work's records and rows and the season's watches.
export type EpisodeWatchChange = TrackingChange & Pick<Schemas["EpisodeWatchChangeOut"], "season_number" | "watches">;
export type AddLibraryResult = TrackingChange & { item: MediaItem };
export type StructureGroup = Schemas["StructureGroupOut"];
export type StructureItem = Schemas["StructureItemOut"];
export type EpisodeWatch = Schemas["EpisodeWatchOut"];
export type MediaStructure = { kind: Schemas["MediaStructureOut"]["kind"]; provider: string; selected_group: string; groups: StructureGroup[]; items: StructureItem[]; related: RelatedMedia[] };
// Omitted fields keep their saved value; inside dates, null clears one.
export type RecordDateInput = { date: string } | { unknown: true } | null;
export type TrackingInput = {
  status?: string; progress?: { value?: number; total?: number | null }; score?: number | null;
  dates?: { started?: RecordDateInput; finished?: RecordDateInput }; notes?: string;
};
// Adding sends the work's summary from the search result as a seed; the server fetches the facts.
export type AddLibrarySeed = Pick<ItemSummary, "source" | "media_type" | "title" | "release_year" | "images">;
export type AddLibraryPayload = { item: AddLibrarySeed } & TrackingInput & { library_category_override?: LibraryClassification["override"] };
export type TrackingEvent = Schemas["TrackingEventOut"];
