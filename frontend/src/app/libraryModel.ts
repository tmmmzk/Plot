import { getLatestEntriesByMedia, getMediaCounts } from "../lib/librarySelectors";
import type { LibraryRecord } from "../types/library";

export type AppLibraryModel = {
  allEntries: LibraryRecord[];
  parentEntries: LibraryRecord[];
  seasonEntries: LibraryRecord[];
  library: LibraryRecord[];
  counts: Record<string, number>;
  entriesById: Map<number, LibraryRecord>;
};

export function buildAppLibraryModel(allEntries: LibraryRecord[]): AppLibraryModel {
  const parentEntries = allEntries.filter((row) => row.scope.season_number === null);
  const seasonEntries = allEntries.filter((row) => row.scope.season_number !== null);
  const library = getLatestEntriesByMedia(parentEntries);

  return {
    allEntries,
    parentEntries,
    seasonEntries,
    library,
    counts: getMediaCounts(library),
    entriesById: new Map(allEntries.map((item) => [item.id, item]))
  };
}
