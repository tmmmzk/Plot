import { getLatestEntries, getMediaCounts } from "../lib/librarySelectors";
import type { LibraryRecord } from "../types/library";

export type AppLibraryModel = {
  allEntries: LibraryRecord[];
  /** Each work's record, for finding a work and for the screens that show works. */
  library: LibraryRecord[];
  /** What the home and library show: a card per record, a TV season's rather than the series that groups it. */
  cardEntries: LibraryRecord[];
  /** The cards with each work's and season's latest playthrough. */
  cards: LibraryRecord[];
  counts: Record<string, number>;
  entriesById: Map<number, LibraryRecord>;
};

export function buildAppLibraryModel(allEntries: LibraryRecord[]): AppLibraryModel {
  const library = getLatestEntries(allEntries.filter((row) => row.scope.season_number === null));
  const cardEntries = allEntries.filter((row) => row.scope.kind !== "season_summary");
  const cards = getLatestEntries(cardEntries);

  return {
    allEntries,
    library,
    cardEntries,
    cards,
    counts: getMediaCounts(cards),
    entriesById: new Map(allEntries.map((item) => [item.id, item]))
  };
}
