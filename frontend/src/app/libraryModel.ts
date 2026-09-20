import { getLatestEntriesByMedia, getMediaCounts } from "../lib/librarySelectors";
import type { LibrarySummary } from "../types/library";

export type AppLibraryModel = {
  allEntries: LibrarySummary[];
  parentEntries: LibrarySummary[];
  seasonEntries: LibrarySummary[];
  statsEntries: LibrarySummary[];
  library: LibrarySummary[];
  counts: Record<string, number>;
  entriesById: Map<number, LibrarySummary>;
};

export function buildAppLibraryModel(allEntries: LibrarySummary[]): AppLibraryModel {
  const parentEntries = allEntries.filter((item) => item.season_number === null);
  const seasonEntries = allEntries.filter((item) => item.season_number !== null);
  const tvParentIdsWithSeason = new Set(
    allEntries.flatMap((item) => item.parent_entry_id === null ? [] : [item.parent_entry_id])
  );
  const statsEntries = allEntries.filter((item) => (
    item.media_type === "tv"
      ? item.season_number !== null || !tvParentIdsWithSeason.has(item.id)
      : item.season_number === null
  ));
  const library = getLatestEntriesByMedia(parentEntries);

  return {
    allEntries,
    parentEntries,
    seasonEntries,
    statsEntries,
    library,
    counts: getMediaCounts(library),
    entriesById: new Map(allEntries.map((item) => [item.id, item]))
  };
}
