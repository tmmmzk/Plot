import { getLatestEntries } from "../lib/librarySelectors";
import type { LibraryRecord } from "../types/library";

export type AppLibraryModel = {
  /** Each work's record, for finding a work and for the screens that show works. */
  library: LibraryRecord[];
  /** What a work's address is looked up in: each work's record, then its seasons'. An address names the work, which
   * any of its records carries, so a work the list holds only a season of is found too, such as a TV work another tab
   * added whose season card a library page opened. */
  addressable: LibraryRecord[];
  entriesById: Map<number, LibraryRecord>;
};

export function buildAppLibraryModel(allEntries: LibraryRecord[]): AppLibraryModel {
  const library = getLatestEntries(allEntries.filter((row) => row.scope.season_number === null));

  return {
    library,
    addressable: [...library, ...allEntries.filter((row) => row.scope.season_number !== null)],
    entriesById: new Map(allEntries.map((item) => [item.id, item]))
  };
}
