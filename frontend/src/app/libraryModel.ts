import { getLatestEntries } from "../lib/librarySelectors";
import type { LibraryRecord } from "../types/library";

export type AppLibraryModel = {
  /** Each work's record, for finding a work and for the screens that show works. */
  library: LibraryRecord[];
  entriesById: Map<number, LibraryRecord>;
};

export function buildAppLibraryModel(allEntries: LibraryRecord[]): AppLibraryModel {
  const library = getLatestEntries(allEntries.filter((row) => row.scope.season_number === null));

  return {
    library,
    entriesById: new Map(allEntries.map((item) => [item.id, item]))
  };
}
